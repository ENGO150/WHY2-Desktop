/*
This is part of WHY2
Copyright (C) 2026 Václav Šmejkal

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

use std::
{
    collections::HashMap,
    time::Instant,
    sync::atomic::Ordering,
};

use tokio::sync::mpsc::Receiver;

use tauri::{ Manager, AppHandle };

use why2_chat::
{
    config,
    consts,
    role::Role,
    options,
    network::
    {
        client::{ self, ClientEvent },
        codes::
        {
            PacketCode,
            SettingValue,
            BanEntry,
            OnlineUser,
            OfflineUser,
            UserScreen,
            ServerSetting,
            StoredMessage,
            MessageColors,
            MessageMedia,
            StoredPrivateMessage,
            WebhookReply,
        },
    },
};

use crate::{ tr, trn };
use crate::types::*;
use crate::state::*;
use crate::emit::*;
use crate::servers;
use crate::net::{ request_picture, picture_arrived, send_packet };
use crate::picture;
use crate::settings::client_settings;

//A LINE THAT NAMES A PICTURE WITHOUT CARRYING IT - THE HISTORY'S OWN, AND THE ONES A SERVER OFFERS
//RATHER THAN PUSHES. THE TEXT IS THE FILENAME, WHICH IS WHAT THE CAPTION SAYS, AND state IS WHAT THERE
//IS TO DO ABOUT THE PICTURE ITSELF (tui/state.rs::push_caption)
fn caption(username: String, filename: String, message_id: u64, timestamp: Option<u64>, hash: [u8; 32], state: PictureState,
    color: Option<u8>, webhook: bool) -> ChatMessage
{
    ChatMessage::new(MessageKind::User, username, filename.clone()).named(color).with_message_id(message_id).at(timestamp).from_webhook(webhook).picture(MessageImage
    {
        filename,
        hash: Some(picture::hex(&hash)),
        source: None,
        state,
        width: 0,
        height: 0,
    })
}

fn private_message(message: StoredPrivateMessage, own: &str, temporary: bool, persistent: bool) -> ChatMessage
{
    let StoredPrivateMessage { message_id, username, sent, text, media, colors, timestamp, reply, hearts, edited, .. } = message;
    let author = if sent { own.to_owned() } else { username.clone() };
    let mut line = ChatMessage::new(MessageKind::Private, author, text.clone())
        .with_message_id(message_id).at(timestamp).colored(colors)
        .direct(DirectPeer { username, outgoing: sent, persistent });
    match media
    {
        Some(MessageMedia::File(hash)) => line = line.picture(MessageImage
        {
            filename: text,
            hash: (!temporary).then(|| picture::hex(&hash)),
            source: None,
            state: if temporary { PictureState::Gone } else if client::image::auto_show_images() { PictureState::Deferred } else { PictureState::Absent },
            width: 0,
            height: 0,
        }),
        Some(MessageMedia::Voice(voice)) => line = line.spoken(&voice),
        None => {},
    }

    line.replying(reply).hearted(hearts).reworded(edited)
}

pub(crate) async fn handle_event(app: &AppHandle, event: ClientEvent)
{
    let state = app.state::<AppState>();

    match event
    {
        ClientEvent::Banned { username } =>
        {
            say(app, ChatMessage::notice(tr!("event.banned", username = &username)).from_server());
            emit(app, UiEvent::UserBanned { username });
        },
        ClientEvent::AttachmentUnavailable { message_id } => popup(app, tr!("attachment.unavailable", message_id = why2_chat::command::format_message_id(message_id))),
        #[cfg(voice)]
        ClientEvent::MediaFrame { generation, .. } => client::media::frame_consumed(generation),
        #[cfg(voice)]
        ClientEvent::MediaFetched { .. } => {},
        #[cfg(voice)]
        ClientEvent::MediaFailed { reason } => popup(app, reason),
        //THE IDENTITY STEPS - THE CONNECT BOX IS STILL UP, ASKING FOR THE NEXT THING
        ClientEvent::Username { disabled_registration, min_uname: min, max_uname: max } =>
        {
            emit(app, UiEvent::RequestUsername { registration: !disabled_registration, min, max });
        },

        ClientEvent::Register => emit(app, UiEvent::RequestPassword { register: true }),
        ClientEvent::Login => emit(app, UiEvent::RequestPassword { register: false }),
        ClientEvent::UsernameRejected => emit(app, UiEvent::UsernameRejected),
        ClientEvent::PasswordRejected { min_pass: min } => emit(app, UiEvent::PasswordRejected { min }),

        ClientEvent::Connected { server_name: server } =>
        {
            say(app, ChatMessage::ok(tr!("event.connected", server_name = &server)));

            //THE SESSION IS HELD FROM THE MOMENT THERE IS A SOCKET, WHICH IS BEFORE ANYBODY HAS SAID WHAT
            //THE SERVER IS CALLED - SO THE NOTIFICATION STARTS OUT NAMING THE ADDRESS AND IS REDRAWN HERE
            #[cfg(target_os = "android")]
            crate::android::name_session(&server);

            emit(app, UiEvent::Connected { server });
        },

        ClientEvent::FirstUser =>
        {
            say(app, ChatMessage::notice(tr!("event.first_user")));
        },

        ClientEvent::Authenticated { role } =>
        {
            *state.role.lock().unwrap() = role;

            emit(app, UiEvent::Authenticated { role: role.to_string() });
            say(app, ChatMessage::ok(tr!("bridge.login_ok")));

            //THE SERVER BACKDATES ITS OWN CLOCK BY min_message_delay WHEN IT AUTHENTICATES SOMEBODY, SO
            //THE FIRST PACKET AFTER LOGIN IS FREE BY CONSTRUCTION - OURS IS BACKDATED TO MATCH, WHICH IS
            //WHAT LETS THE FIRST THING THE USER DOES GO OUT AT ONCE. THE ROSTER IS NOT ONE OF THOSE ANY
            //MORE: THE SERVER SENDS IT UNASKED THE MOMENT IT LETS SOMEBODY IN
            *state.last_sent.lock().unwrap() = Instant::now() - ROSTER_GAP;

            //THE SERVER'S PICTURE IS ASKED FOR, NEVER PUSHED
            if let Some(write_stream) = state.write_stream.lock().await.clone()
            {
                send_packet(&state, &write_stream, PacketCode::ServerIconRequest).await;
            }
        },

        //A ROLE WAS SET, ON ANYBODY
        ClientEvent::Role { role, username } =>
        {
            if username == *state.username.lock().unwrap() { *state.role.lock().unwrap() = role; }

            emit(app, UiEvent::Role { role: role.to_string(), rank: rank(role), username });
        },

        //None = EVERY PANE, Some(None) = THE LOBBY
        ClientEvent::Message { message: text, username, id, message_id, colors, channel, timestamp, reply, webhook } =>
        {
            let mut message = ChatMessage::new(MessageKind::User, username.clone(), text).with_message_id(message_id)
                .at(timestamp).colored(colors).replying(reply).from_webhook(webhook);
            if !webhook
            {
                state.user_ids.lock().unwrap().insert(username, id);
                message = message.with_id(id);
            }

            let channel = if webhook { Some(String::new()) } else { channel.map(Option::unwrap_or_default) };
            say_in(app, message, channel);
        },

        //A PICTURE SOMEBODY SENT, DECODED BY THE CRATE AND READY TO DRAW. IT IS A LINE THEY SAID LIKE ANY
        //OTHER - THEIR NAME AND THEIR FACE OVER IT - WITH THE PICTURE WHERE THE TEXT WOULD BE
        ClientEvent::ImageDisplay { username, filename, message_id, timestamp, image, username_color: color, hash, webhook } =>
        {
            match picture::encode(image, filename.clone(), Some(hash)).await
            {
                Some(image) => say_in(app, ChatMessage::new(MessageKind::User, username, filename.clone())
                    .named(color).with_message_id(message_id).at(timestamp).from_webhook(webhook).picture(image),
                    webhook.then(String::new)),

                //IT DECODED AND STILL WOULD NOT ENCODE, WHICH IS THE SAME NEWS TO EVERYBODY LOOKING AT IT
                None => say(app, ChatMessage::error(tr!("event.image_failed", username, filename))),
            }
        },

        //AN OFFER THE CACHE COULD NOT ANSWER. THE CAPTION GOES UP AS A LINE LIKE ANY OTHER, THE PICTURE
        //IS ASKED FOR HERE, AND THE ImageData THAT COMES BACK FILLS IT - NOBODY CHOOSES TO SEE A PICTURE
        //THAT IS BEING SENT TO THEM ANYWAY, SO THERE IS NO BUTTON ON IT
        ClientEvent::AttachmentPending { username, filename, message_id, timestamp, hash, username_color: color, webhook } =>
        {
            say_in(app, caption(username, filename, message_id, timestamp, hash, PictureState::Waiting, color, webhook),
                webhook.then(String::new));

            request_picture(&state, hash).await;
        },

        //THE SAME LINE WITH THE BUTTON STILL ON IT: auto_show_images IS OFF, SO NOBODY ASKED FOR THIS
        //PICTURE AND NOTHING IS COMING UNTIL SOMEBODY CLICKS
        ClientEvent::AttachmentOffer { username, filename, message_id, timestamp, hash, username_color: color, webhook } =>
        {
            say_in(app, caption(username, filename, message_id, timestamp, hash, PictureState::Absent, color, webhook),
                webhook.then(String::new));
        },

        //ANOTHER CHANNEL'S PICTURE, LOADED WHEN ITS PANE IS LOOKED AT
        ClientEvent::AttachmentParked { channel, username, filename, message_id, timestamp, hash, username_color: color, webhook } =>
        {
            let state = match client::image::auto_show_images()
            {
                true => PictureState::Deferred,
                false => PictureState::Absent,
            };

            say_in(app, caption(username, filename, message_id, timestamp, hash, state, color, webhook), Some(channel));
        },

        //A VOICE MESSAGE, FILED BY CHANNEL
        ClientEvent::VoiceMessage { username, message_id, timestamp, voice, username_color: color, channel } =>
        {
            let message = ChatMessage::new(MessageKind::User, username, "").named(color).with_message_id(message_id).at(timestamp).spoken(&voice);

            say_in(app, message, channel.map(Option::unwrap_or_default));

            //PUSHED WHOLE, SO USUALLY CACHED
            #[cfg(voice)]
            crate::voice_message::shape(app, voice.hash).await;
        },

        //A CLIP ASKED FOR TO PLAY
        ClientEvent::VoiceData { hash, valid } =>
        {
            picture_arrived(&state, &hash).await;

            #[cfg(voice)]
            crate::voice_message::delivered(app, hash, valid);

            #[cfg(not(voice))]
            let _ = valid;
        },

        //RECORDING OR PLAYING FAILED
        ClientEvent::VoiceMessageFailed { reason } =>
        {
            #[cfg(voice)]
            crate::voice_message::failed(app);

            say(app, ChatMessage::error(reason));
        },

        //A CLICKED CAPTION THE CACHE COULD NOT ANSWER, SO THE SERVER IS ASKED AFTER ALL
        ClientEvent::AttachmentRequest { hash } => request_picture(&state, hash).await,

        //IT PASSED THE SERVER'S HEADER CHECK AND STILL WOULD NOT DECODE, SO SAY SO WHERE IT WOULD HAVE BEEN
        ClientEvent::AttachmentPreviewUnavailable { username, filename, message_id, hash, timestamp, username_color: color, webhook } =>
        {
            say_in(app, caption(username, filename, message_id, timestamp, hash, PictureState::Absent, color, webhook),
                webhook.then(String::new));
        },

        //THE ANSWER TO A CAPTION SOMEBODY ASKED TO SEE - OR THE LACK OF ONE, WHICH THE CAPTION THEN SAYS.
        //THE FILENAME IS NOT IN IT: THE LINE IT BELONGS TO HAS CARRIED THAT SINCE THE HISTORY ARRIVED
        ClientEvent::ImageData { hash, image } =>
        {
            picture_arrived(&state, &hash).await;

            //A CLIP FETCHED FOR ITS WAVEFORM
            #[cfg(voice)]
            if crate::voice_message::fetched(app, hash).await { return }

            //AN AVATAR THAT DID NOT COME MAY BE ASKED FOR AGAIN
            if image.is_none() { state.avatars.lock().unwrap().remove(&hash); }

            let hex = picture::hex(&hash);

            //THE SERVER'S PICTURE, RESAMPLED HERE AND KEPT FOR THE LIST
            let icon = *state.server_icon.lock().unwrap() == Some(hash);

            if let Some(frames) = image.as_ref().filter(|_| icon)
            {
                let sources = picture::icon_sizes(frames.clone()).await;

                servers::store_icon(&hex, &sources);
                emit(app, UiEvent::ServerIconImage { hash: hex.clone(), sources });
            }

            let image = match image
            {
                Some(image) => picture::encode(image, String::new(), Some(hash)).await,
                None => None,
            };

            emit(app, UiEvent::ImageData { hash: hex, image });
        },

        //THE LINE CARRIES WHO IT IS WITH RATHER THAN SAYING SO IN ITS OWN TEXT: THE WINDOW FILES IT INTO
        //THAT PERSON'S CONVERSATION, WHERE "TO" AND "FROM" ARE WHICH SIDE THE LINE IS ON
        ClientEvent::PrivateMessageRecv { message_id, timestamp, reply, message, username, colors, persistent, .. } =>
        {
            let peer = DirectPeer { username: username.clone(), outgoing: false, persistent };
            say(app, ChatMessage::new(MessageKind::Private, username, message)
                .with_message_id(message_id).at(timestamp).replying(reply).colored(colors).direct(peer));
        },

        ClientEvent::PrivateMessageSent { message_id, timestamp, reply, message, username, message_color } =>
        {
            let own = state.username.lock().unwrap().clone();
            let peer = DirectPeer { username, outgoing: true, persistent: false };
            say(app, ChatMessage::new(MessageKind::Private, own, message)
                .with_message_id(message_id).at(timestamp).replying(reply)
                .colored(MessageColors { username_color: None, message_color }).direct(peer));
        },

        ClientEvent::PrivateMedia { message, temporary_file, persistent } =>
        {
            let own = state.username.lock().unwrap().clone();
            say(app, private_message(message, &own, temporary_file, persistent));
        },

        ClientEvent::PrivateHistory { messages, start, more, older, .. } =>
        {
            let own = state.username.lock().unwrap().clone();
            let messages = messages.into_iter().map(|message| private_message(message, &own, false, true)).collect();
            emit(app, UiEvent::PrivateHistory { messages, start: ui_message_id(start), more, older });
        },

        ClientEvent::PrivateUnread { next, senders } => emit(app, UiEvent::PrivateUnread
        {
            next: ui_message_id(next),
            senders: senders.into_iter().map(|(name, count, newest)| (name, count, ui_message_id(newest))).collect(),
        }),
        ClientEvent::PrivateUploadUnavailable => popup(app, tr!("pm.recipient_unavailable")),

        //ONE PAGE OF THE LOBBY'S HISTORY - THE NEWEST AT LOGIN, AN OLDER ONE WHEN ASKED
        ClientEvent::History { messages, start, more, kept, older, webhook_ids } =>
        {
            //A PICTURE IS LOADED WHEN IT IS LOOKED AT
            let state = match client::image::auto_show_images()
            {
                true => PictureState::Deferred,
                false => PictureState::Absent,
            };

            let messages = messages.into_iter().map(|StoredMessage { message_id, username, text, colors, attachment: image, timestamp, reply, hearts, edited, pinned, voice }|
            {
                let webhook = webhook_ids.contains(&message_id);
                match (image, voice)
                {
                    (_, Some(voice)) => ChatMessage::new(MessageKind::User, username, text).named(colors.username_color).with_message_id(message_id)
                        .at(timestamp).from_webhook(webhook).spoken(&voice).hearted(hearts).pinned(pinned),
                    (Some(hash), None) => caption(username, text, message_id, timestamp, hash, state, colors.username_color, webhook).hearted(hearts).pinned(pinned),
                    (None, None) => ChatMessage::new(MessageKind::User, username, text).with_message_id(message_id).at(timestamp).from_webhook(webhook).colored(colors)
                        .replying(reply).hearted(hearts).reworded(edited).pinned(pinned),
                }
            }).collect::<Vec<ChatMessage>>();

            if !older && kept > 0 { say(app, ChatMessage::title(tr!("event.timeline"))); }

            emit(app, UiEvent::History { messages, start, more, older });
        },

        //SOMEBODY IN OUR CHANNEL IS WRITING
        ClientEvent::Typing { username } =>
        {
            if config::read_config::<bool>("typing_indicator") && !is_us(&state, &username)
            {
                emit(app, UiEvent::Typing { username, ttl: consts::TYPING_TIMEOUT.as_millis() as u64 });
            }
        },

        //A PROFILE, ASKED FOR OR JUST STORED
        ClientEvent::Profile { username, profile, own, saved } =>
        {
            state.profiles_seen.store(true, Ordering::Relaxed);

            //A QUIET ANSWER ONLY FILLS THE STORE
            let quiet =
            {
                let mut asked = state.profile_quiet.lock().unwrap();

                match asked.iter().position(|asked| *asked == username)
                {
                    Some(index) => { asked.remove(index); true },
                    None => false,
                }
            };

            if saved { say(app, ChatMessage::ok(tr!("event.profile_saved"))); }

            //THE PICTURE IS FETCHED LIKE A CAPTION'S, ONCE A SESSION
            let fresh = profile.avatar.filter(|hash| state.avatars.lock().unwrap().insert(*hash));

            if let (Some(hash), Some(events)) = (fresh, state.events.lock().unwrap().clone())
            {
                client::image::fetch_image(hash, events);
            }

            emit(app, UiEvent::Profile { profile: ProfileInfo::new(username, profile), own, open: !quiet && !saved, saved });
        },

        ClientEvent::AccountRenameResult { username } =>
        {
            if let Some(name) = &username
            {
                let previous = std::mem::replace(&mut *state.username.lock().unwrap(), name.clone());
                let mut ids = state.user_ids.lock().unwrap();
                if let Some(id) = ids.remove(&previous) { ids.insert(name.clone(), id); }
                drop(ids);

                emit_voice(app);
                say(app, ChatMessage::ok(tr!("event.account_renamed", username = name)));
            }

            emit(app, UiEvent::AccountRenameResult { username });
        },

        //A PASSWORD CHANGE CAME BACK
        ClientEvent::Passwd { changed: ok } =>
        {
            if ok { say(app, ChatMessage::ok(tr!("event.password_changed"))); }

            emit(app, UiEvent::Passwd { ok });
        },

        //AN ACCOUNT DELETION CAME BACK, THE SERVER HANGS UP NEXT
        ClientEvent::AccountDeleted { deleted: ok } =>
        {
            if ok { *state.disconnect_reason.lock().unwrap() = Some(tr!("event.account_deleted")); }

            emit(app, UiEvent::AccountDeleted { ok });
        },

        //OUR AVATAR OR THE SERVER'S ICON COULD NOT BE CUT
        ClientEvent::AvatarFailed { error } => popup(app, error),

        //THE SERVER STORED A COLOR. IT KEEPS THEM NOW, SO THERE IS NOTHING HERE TO WRITE DOWN - AND
        //NOTHING IN THE PANE CHANGES COLOR FOR IT, EVERY LINE KEEPING THE COLORS IT WAS SAID IN
        ClientEvent::Colors { colors: None } => popup(app, tr!("event.color_set")),

        //OUR COLORS AT LOGIN, FOR THE PROFILE EDITOR
        ClientEvent::Colors { colors: Some(colors) } =>
        {
            emit(app, UiEvent::OwnColors { username_color: colors.username_color, message_color: colors.message_color });
        },

        //THE SERVER'S PICTURE, FETCHED LIKE AN AVATAR
        ClientEvent::ServerIcon { hash, save } =>
        {
            if save
            {
                say(app, ChatMessage::ok(match hash
                {
                    Some(_) => tr!("event.server_icon_set"),
                    None => tr!("event.server_icon_removed"),
                }));
            }

            *state.server_icon.lock().unwrap() = hash;

            if let (Some(hash), Some(events)) = (hash, state.events.lock().unwrap().clone())
            {
                client::image::fetch_image(hash, events);
            }

            emit(app, UiEvent::ServerIcon { hash: hash.as_ref().map(picture::hex) });
        },

        ClientEvent::ServerSay { message } =>
        {
            say(app, ChatMessage::notice(message).from_server());
        },

        //THE PACKET NAMES THE USER WHOLE - THEIR ID, THEIR COLOR AND WHAT THEY ARE ON - SO THE ROSTER
        //ADDS THE ROW ITSELF. NOTHING IS ASKED FOR: A List BEHIND EVERY JOIN IS A PACKET PER ARRIVAL,
        //AND EVERYBODY STARTS IN THE LOBBY
        ClientEvent::Join { username, username_color, id, device, role } =>
        {
            state.user_ids.lock().unwrap().insert(username.clone(), id);
            say(app, ChatMessage::ok(tr!("event.joined", username = &username)).from_server());

            emit(app, UiEvent::UserJoined { user: OnlineUserInfo
            {
                username,
                username_color,
                id,
                channel: None,
                device: device.as_ref().map(|device| device_label(device).to_string()),
                role: role.to_string(),
                rank: rank(role),
            } });
        },

        //THE Leave PACKET NAMES THE USER, SO THE ROSTER CAN DROP THEM ITSELF
        ClientEvent::Leave { username, id, registered } =>
        {
            if !registered { state.user_ids.lock().unwrap().remove(&username); }
            say(app, ChatMessage::system(tr!("event.left", username)).from_server());
            emit(app, UiEvent::UserLeft { id, registered });

            //Visibility changes also send Leave. VoiceLeave owns the call roster.
        },

        ClientEvent::List { users, offline } =>
        {
            let names: HashMap<_, _> = users.iter().map(|user| (user.id, &user.username))
                .chain(offline.iter().flatten().map(|user| (user.id, &user.username))).collect();
            let renamed =
            {
                let mut ids = state.user_ids.lock().unwrap();
                let mut renamed = Vec::new();
                ids.retain(|previous, id|
                {
                    if let Some(&username) = names.get(id)
                    {
                        if previous != username
                        {
                            renamed.push((previous.clone(), username.clone()));
                            return false;
                        }
                    }
                    true
                });
                ids.extend(names.iter().map(|(&id, &name)| (name.clone(), id)));
                renamed
            };

            if !renamed.is_empty()
            {
                {
                    let mut voice = state.voice_roster.lock().unwrap();
                    for (id, (name, _)) in voice.iter_mut()
                    {
                        if let Some(&username) = names.get(id) { name.clone_from(username); }
                    }
                }
                emit_voice(app);
                for (previous, username) in renamed
                {
                    emit(app, UiEvent::UserRenamed { previous, username });
                }
            }

            //THE ROSTER FEEDS THE SIDEBAR EITHER WAY; ONLY A /list THE USER TYPED ALSO ECHOES A BLOCK
            if state.list_requested.swap(false, Ordering::Relaxed)
            {
                let here = options::get_channel();

                block(app, heading(tr!("event.list.title", count = users.len())), users.iter().map(|user| BlockRow
                {
                    depth: 0,
                    id: Some(user.id),
                    text: user.username.clone(),
                    note: user.channel.clone().map(|channel| format!("#{channel}")),
                    color: user.username_color,
                    device: user.device.as_ref().map(|device| device_label(device).to_string()),
                    accent: user.channel.clone().unwrap_or_default() == here,
                }).collect());
            }

            let users = users.into_iter()
                .map(|OnlineUser { username, username_color, id, channel, device, role }| OnlineUserInfo
                {
                    username,
                    username_color,
                    id,
                    channel,
                    device: device.as_ref().map(|device| device_label(device).to_string()),
                    role: role.to_string(),
                    rank: rank(role),
                }).collect();

            //A SERVER THAT KEEPS ITS REGISTERED USERS TO ITSELF SENDS NONE AT ALL, WHICH IS NOT THE SAME
            //THING AS SENDING AN EMPTY LIST - THE FIRST HAS NO SUCH PANEL AND THE SECOND HAS AN EMPTY ONE
            let offline = offline.map(|offline| offline.into_iter()
                .map(|OfflineUser { id, username, username_color, role }| OfflineUserInfo { id, username, username_color, role: role.to_string(), rank: rank(role) })
                .collect());

            emit(app, UiEvent::Users { users, offline });
        },

        //NOT A TREE: THE OWNER IS A HEADING AND THEIR FILES ARE THE ROWS UNDER IT. THE TWO IDS TRAVEL
        //TOGETHER ALL THE WAY TO THE WINDOW, BECAUSE THEY ARE THE TWO ARGUMENTS TO /download. AN EMPTY
        //ANSWER OPENS THE WINDOW ALL THE SAME - THE TUI PRINTS A LINE SAYING SO, BUT A WINDOW THAT REFUSED
        //TO OPEN WOULD LOOK LIKE A BUTTON THAT DOES NOTHING
        ClientEvent::Files { users } =>
        {
            let owners = users.into_iter().map(|user| FileOwnerInfo
            {
                id: user.id,
                username: user.username,
                files: user.upload.into_iter().map(|(name, id)| FileInfo { id, name }).collect(),
            }).collect();

            emit(app, UiEvent::Files { owners });
        },

        //ASKED FOR BY /server bans, AND SENT AGAIN AFTER EVERY BAN AND PARDON - THE IDS RENUMBER WHEN ONE
        //IS LIFTED, SO THE ANSWER IS THE NEW LIST RATHER THAN AN 'OK' OVER A STALE ONE
        ClientEvent::ServerBans { usernames: users, addresses: ips } =>
        {
            if users.is_empty() && ips.is_empty() { return say(app, ChatMessage::system(tr!("event.bans.none"))) }

            let total = users.len() + ips.len();
            let mut rows = Vec::new();

            //TWO SECTIONS, EACH NUMBERED FROM ITS OWN ZERO - THE HEADING NAMES THE ACTION THAT LIFTS IT
            for (name, bans) in [(tr!("event.bans.users"), users), (tr!("event.bans.addresses"), ips)]
            {
                if bans.is_empty() { continue }

                rows.push(BlockRow
                {
                    depth: 0,
                    id: None,
                    text: name,
                    note: None,
                    color: None,
                    device: None,
                    accent: false,
                });

                rows.extend(bans.into_iter().map(|BanEntry { id, subject }| BlockRow
                {
                    depth: 1,
                    id: Some(id),
                    text: subject,
                    note: None,
                    color: None,
                    device: None,
                    accent: false,
                }));
            }

            block(app, heading(tr!("event.bans.title", count = total)), rows);
        },

        //server.toml CAME BACK - EITHER THE COPY THE BOX ASKED FOR, OR THE ONE THE SERVER JUST STORED.
        //THE ANSWER TO A SAVE IS THE CONFIG AS IT ACTUALLY STANDS, SO A ROW IT REFUSED SNAPS BACK
        ClientEvent::ServerSettings { settings, saved } =>
        {
            if saved { say(app, ChatMessage::ok(tr!("event.server_settings_saved"))) }

            let settings = settings.into_iter().map(|ServerSetting { key, value, section, description, restart }| SettingRow
            {
                key,
                value: match value
                {
                    SettingValue::Toggle(on) => SettingValueInfo::Toggle(on),
                    SettingValue::Number(number) => SettingValueInfo::Number(number),
                    SettingValue::Text(text) => SettingValueInfo::Text(text),
                },
                section,
                description,
                restart,
            }).collect();

            emit(app, UiEvent::ServerSettings { settings, saved });
        },

        //SIDEBAR-ONLY - THE SERVER BROADCASTS THESE TO EVERYONE, WHICH IS ALREADY THE WHOLE TRUTH ABOUT
        //WHICH CHANNELS EXIST: ONE LIVES EXACTLY AS LONG AS SOMEBODY SITS IN IT
        ClientEvent::ChannelChanged { channel } =>
        {
            emit(app, UiEvent::ChannelChanged { channel });

            //THE VOICE ROSTER IS PER CHANNEL, AND THE NEW ONE'S ARRIVES UNASKED RIGHT BEHIND THIS PACKET
            state.voice_roster.lock().unwrap().clear();
            state.voice_activity.lock().unwrap().clear();

            emit_voice(app);
        },
        ClientEvent::ChannelCreated { channel: name } => emit(app, UiEvent::ChannelCreated { name }),
        ClientEvent::ChannelDestroyed { channel: name } => emit(app, UiEvent::ChannelDestroyed { name }),

        //THE SESSION IS PARKED ON THE ANSWER - THE REPLY CHANNEL IS PUT ASIDE FOR answer_tofu()
        ClientEvent::TofuPrompt { request } =>
        {
            let client::TofuRequest { host, hash, mismatch, pinned, reply } = request;

            *state.tofu_reply.lock().unwrap() = Some(reply);

            emit(app, UiEvent::TofuPrompt { host, hash, pinned, mismatch });
        },

        //REFUSING THE CHECK JUST ENDS THE SESSION
        ClientEvent::TofuError =>
        {
            emit(app, UiEvent::Disconnected { reason: Some(tr!("bridge.identity_rejected")), said: false });
        },

        //THE SERVER WENT AWAY BETWEEN THE TWO CONNECTIONS - THE KEY IS PINNED NOW, THE SOCKET IS NOT
        ClientEvent::ReconnectFailed =>
        {
            emit(app, UiEvent::Disconnected { reason: Some(tr!("event.reconnect_failed")), said: false });
        },

        //UNLIKE TofuError THERE WAS NO PROMPT TO EXPLAIN ITSELF, SO THE REASON GOES BACK WITH THE BOX
        ClientEvent::HandshakeFailed { reason } => emit(app, UiEvent::Disconnected { reason: Some(reason), said: false }),

        ClientEvent::TofuSkip { hash } =>
        {
            say(app, ChatMessage::error(tr!("event.tofu_skip.title")));
            say(app, ChatMessage::notice(tr!("event.tofu_skip.body")));
            say(app, ChatMessage::notice(hash));
        },

        ClientEvent::Upload { uid, filename, size: total } => transfer(app, uid, filename, total, true, false),
        ClientEvent::Attachment { uid, filename, size: total } => transfer(app, uid, filename, total, true, true),
        ClientEvent::Download { uid, filename, size: total } => transfer(app, uid, filename, total, false, false),

        //ONLY A NEW PERCENT IS WORTH AN EVENT
        ClientEvent::TransferProgress { uid, done } =>
        {
            let moved = match state.transfers.lock().unwrap().get_mut(&uid)
            {
                Some((total, last)) =>
                {
                    let percent = percent(done, *total);
                    let moved = percent != *last;

                    *last = percent;
                    moved
                },

                None => false,
            };

            if moved { emit(app, UiEvent::TransferProgress { uid: uid.to_string(), done }); }
        },

        ClientEvent::UploadDone { uid, filename: _ } | ClientEvent::Downloaded { uid, filename: _ } => transfer_done(app, &state, uid, true),
        ClientEvent::DownloadFailed { uid, filename: _ } => transfer_done(app, &state, uid, false),

        ClientEvent::UploadLimit => popup(app, tr!("event.upload_limit")),

        ClientEvent::Uploaded { username, filename } =>
        {
            say(app, ChatMessage::plain(tr!("event.uploaded", username, filename)).from_server());
        },

        ClientEvent::ServerWebhookReply { reply } =>
        {
            let text = match reply
            {
                WebhookReply::Created { id, name, url } =>
                {
                    say(app, ChatMessage::notice(tr!("event.webhook.created", id, name)));
                    say(app, ChatMessage::plain(url));
                    return;
                },
                WebhookReply::Removed { id, name } => tr!("event.webhook.removed", id, name),
                WebhookReply::List { hooks } if hooks.is_empty() => tr!("event.webhook.empty"),
                WebhookReply::List { hooks } =>
                {
                    let hooks = hooks.into_iter().map(|(id, name)| format!("#{id}  {name}")).collect::<Vec<_>>().join("\n");
                    format!("{}\n{hooks}", tr!("event.webhook.list"))
                },
                WebhookReply::NotFound => tr!("event.webhook.not_found"),
                WebhookReply::InvalidName => tr!("event.webhook.invalid_name", max = consts::MAX_WEBHOOK_NAME_BYTES),
                WebhookReply::IdLimit => tr!("event.webhook.id_limit"),
                WebhookReply::Failed => tr!("event.webhook.failed"),
            };

            say(app, ChatMessage::notice(text));
        },

        ClientEvent::Muted => say(app, ChatMessage::notice(tr!("event.muted"))),

        ClientEvent::Deleted { message_id } => emit(app, UiEvent::Deleted { message_id: ui_message_id(message_id) }),

        ClientEvent::Hearts { message_id, hearts } => emit(app, UiEvent::Hearts { message_id: ui_message_id(message_id), hearts }),

        ClientEvent::Edited { message_id, text } => emit(app, UiEvent::Edited { message_id: ui_message_id(message_id), text }),

        //A MESSAGE WAS PINNED OR UNPINNED, WHEREVER IT IS
        ClientEvent::Pinned { message_id, pinned } => emit(app, UiEvent::Pinned { message_id, pinned }),

        //  /pins - EVERY PINNED MESSAGE, AS A CARD IN THE PANE. THE TUI PRINTS THE SAME LIST INTO ITS
        //SCROLLBACK, SO IT ARRIVES WHOLE AND IS DRAWN WHERE IT WAS ASKED FOR
        ClientEvent::Pins { messages, webhook_ids } =>
        {
            let messages = messages.into_iter().map(|StoredMessage { message_id, username, text, colors, attachment: image, voice, .. }|
            {
                let message = ChatMessage::new(MessageKind::User, username, text.clone()).with_message_id(message_id).colored(colors)
                    .from_webhook(webhook_ids.contains(&message_id));

                //A PICTURE IS ITS FILENAME AND A CLIP HAS NO TEXT AT ALL - THE WINDOW SAYS WHAT IT IS
                match (image, voice)
                {
                    (_, Some(voice)) => message.spoken(&voice),
                    (Some(hash), None) => message.picture(MessageImage
                    {
                        filename: text,
                        hash: Some(picture::hex(&hash)),
                        source: None,
                        state: PictureState::Absent,
                        width: 0,
                        height: 0,
                    }),
                    (None, None) => message,
                }
            }).collect();

            emit(app, UiEvent::Pins { messages });
        },

        //THE CALL. THE CRATE OWNS EVERY PART OF IT - THE UDP HANDSHAKE, THE DEVICES, THE MIXING - SO ALL
        //THAT IS LEFT HERE IS TO SAY WHO IS IN IT AND WHO IS TALKING
        //A BUILD WITHOUT THE CALL NEVER RECEIVES ONE OF THESE, BUT THE EVENT IT ARRIVES AS IS THE SAME
        //ENUM EITHER WAY - SO THE ARM STANDS AND ONLY THE ROSTER IT BUILDS IS THE VOICE CLIENT'S
        ClientEvent::VoiceActivity { users } =>
        {
            #[cfg(voice)]
            { *state.voice_activity.lock().unwrap() = users.into_iter().map(voice_user).collect(); }

            #[cfg(not(voice))]
            let _ = users;

            emit_voice(app);
        },

        //THE CHANNEL'S WHOLE VOICE ROSTER, US EXCLUDED - IT ARRIVES AT LOGIN, ON A CHANNEL SWITCH AND ON
        //JOINING THE CALL, SO THE PANEL SAYS WHO IS IN VOICE WHETHER OR NOT WE EVER JOIN IT OURSELVES.
        //IT IS THE TRUTH AND NOT AN ADDITION: WHAT IT CARRIES REPLACES WHAT WE HELD
        ClientEvent::VoiceRoster { clients } =>
        {
            *state.voice_roster.lock().unwrap() = clients.into_iter().map(|(id, username, muted)| (id, (username, muted))).collect();

            emit_voice(app);
        },

        ClientEvent::VoiceJoin { id, username, muted } =>
        {
            state.voice_roster.lock().unwrap().insert(id, (username, muted));

            emit_voice(app);
        },

        ClientEvent::MuteVoice { id, muted } =>
        {
            if let Some((_, mic_muted)) = state.voice_roster.lock().unwrap().get_mut(&id)
            {
                *mic_muted = muted;
            }

            emit_voice(app);
        },

        ClientEvent::VoiceLeave { id } =>
        {
            state.voice_roster.lock().unwrap().remove(&id);

            emit_voice(app);
        },

        ClientEvent::VoiceEnabled =>
        {
            state.voice_enabled.store(true, Ordering::Relaxed);

            say(app, ChatMessage::ok(tr!("event.voice_enabled")));
            emit_voice(app);
        },

        ClientEvent::VoiceDisabled { moved } =>
        {
            state.voice_enabled.store(false, Ordering::Relaxed);

            //ONLY OUR OWN HALF OF THE PANEL GOES - THE OTHERS ARE STILL IN VOICE, WE JUST STOPPED HEARING THEM
            state.voice_activity.lock().unwrap().clear();

            say(app, ChatMessage::system(if moved { tr!("event.voice_moved") } else { tr!("event.voice_disabled") }));
            emit_voice(app);
        },

        //THE VOICE CLIENT POINTED THE CONFIG BACK AT THE DEVICE THAT IS ACTUALLY PLAYING, SO THE ROWS IN
        //THE BOX ARE NOW BEHIND WHAT client.toml HOLDS - THEY ARE SENT AGAIN RATHER THAN LEFT LYING
        ClientEvent::VoiceDeviceFailed =>
        {
            say(app, ChatMessage::error(tr!("event.device_failed")));

            //ON A PHONE THE DEVICE THAT REFUSED IS USUALLY THE ONE THE ROUTE BUTTON JUST ASKED FOR, AND
            //THE CALL IS STILL COMING OUT OF THE OTHER SPEAKER - SO THE BUTTON GOES BACK TO SAYING SO
            #[cfg(target_os = "android")]
            crate::android::route_failed();

            emit(app, UiEvent::ClientSettings { settings: client_settings() });

            //AND THE STRIP REDRAWS WITH IT, SINCE WHERE THE CALL IS PLAYING IS PART OF THAT PICTURE
            emit_voice(app);
        },

        ClientEvent::VoiceHandshakeFailed =>
        {
            say(app, ChatMessage::error(tr!("event.voice_handshake_failed")));
        },

        ClientEvent::Socks5Voice =>
        {
            say(app, ChatMessage::error(tr!("event.socks5_voice")));
        },
        //THE SHARE ITSELF IS THE CRATE'S: IT CAPTURES, ENCODES AND SENDS, AND THE SERVER ANSWERS THE
        //TOGGLE. ALL THAT IS LEFT HERE IS TO SAY WHETHER IT IS RUNNING - WHICH MONITOR IT IS POINTED AT
        //IS THE Screens WINDOW'S TO BADGE, AND THE TUI SAYS NO MORE THAN THIS EITHER
        ClientEvent::Screen { enabled } =>
        {
            //A SHARE WITHOUT SOUND SAYS SO
            #[cfg(screen)]
            let silent = !why2_chat::network::screen::client::options::get_share_audio();
            #[cfg(not(screen))]
            let silent = false;

            say(app, ChatMessage::ok(match enabled
            {
                true if silent => tr!("event.screen.started_silent"),
                true => tr!("event.screen.started"),
                false => tr!("event.screen.stopped"),
            }));

            emit_screen(app);
        },

        ClientEvent::ScreenFailed { reason } =>
        {
            say(app, ChatMessage::error(tr!("event.screen.failed", reason)));

            emit_screen(app);
        },

        //ASKED FOR AND NEVER PUSHED: THE SERVER ANSWERS /screens AND SAYS NOTHING WHEN SOMEBODY STARTS,
        //SO IT OPENS THE SAME WINDOW THE MONITORS ARE PICKED IN - THE TWO HALVES OF ONE SUBJECT
        ClientEvent::Screens { users } =>
        {
            emit(app, UiEvent::Screens
            {
                users: users.into_iter().map(|UserScreen { id, username }| ScreenUserInfo { id, username }).collect(),
            });
        },

        //THE FRAMES ARE ALREADY ON THEIR WAY TO THE SINK BY NOW - ALL THIS DOES IS TELL THE PANE WHOSE
        //PICTURE IT IS ABOUT TO BE DRAWING, SO IT CAN ASK FOR THE FRAMES AND MAKE ROOM FOR THEM
        ClientEvent::Attach { username } =>
        {
            say(app, ChatMessage::plain(tr!("event.screen.attach", username = &username)));

            emit(app, UiEvent::Watching { username: Some(username) });
        },

        //EITHER WE STOPPED WATCHING OR THE SHARE DID - EITHER WAY THERE IS NOTHING LEFT TO DRAW
        ClientEvent::Deattach { username } =>
        {
            state.screen_channel.lock().unwrap().take();

            say(app, ChatMessage::plain(tr!("event.screen.deattach", username)));

            emit(app, UiEvent::Watching { username: None });
        },

        ClientEvent::MuteScreen { muted } =>
        {
            say(app, ChatMessage::plain(if muted { tr!("event.screen.muted") } else { tr!("event.screen.unmuted") }));

            emit(app, UiEvent::ScreenMuted { muted });
        },

        //BROADCAST TO EVERYBODY, US INCLUDED - ClientEvent::Screen ALREADY SAID IT ON THIS END, WHICH IS
        //WHY OUR OWN NAME IS THE ONE THING THESE TWO ARE FILTERED ON. THEY ARE THE SERVER TALKING TO THE
        //WHOLE ROOM, SO THEY CARRY ITS NAME IN FRONT THE WAY THE TUI'S DO
        ClientEvent::Screenshare { username } =>
        {
            if !is_us(&state, &username)
            {
                say(app, ChatMessage::notice(tr!("event.screen.peer_started", username)).from_server());
            }
        },

        ClientEvent::ScreenshareEnd { username } =>
        {
            if !is_us(&state, &username)
            {
                say(app, ChatMessage::system(tr!("event.screen.peer_stopped", username)).from_server());
            }
        },

        //THE OTHER DIRECTION: SOMEBODY IS WATCHING WHAT WE ARE SHARING. THE SERVER SENDS THESE TO THE
        //SHARER ALONE AND TO NOBODY ELSE, SO THERE IS NOBODY TO FILTER OUT - AND NO [SERVER] IN FRONT,
        //SINCE THIS IS NOT AN ANNOUNCEMENT TO A ROOM
        ClientEvent::Attached { username } =>
        {
            say(app, ChatMessage::plain(tr!("event.screen.attached", username)));
        },

        ClientEvent::Deattached { username } =>
        {
            say(app, ChatMessage::plain(tr!("event.screen.deattached", username)));
        },

        ClientEvent::SpamWarning => popup(app, tr!("event.spam_warning")),
        ClientEvent::InvalidUsage => popup(app, tr!("bridge.invalid_usage")),
        ClientEvent::DisabledFeature =>
        {
            //A QUIET PROFILE ASK WAS REFUSED BEFORE ANY CAME BACK - THE SERVER KEEPS NONE
            let quiet = !state.profile_quiet.lock().unwrap().is_empty() && !state.profiles_seen.load(Ordering::Relaxed);

            match quiet
            {
                true =>
                {
                    state.profiles_off.store(true, Ordering::Relaxed);
                    state.profile_quiet.lock().unwrap().clear();
                    state.profile_queue.lock().unwrap().clear();

                    emit(app, UiEvent::ProfilesDisabled);
                },

                false => popup(app, tr!("event.disabled_feature")),
            }
        },

        //THE SERVER IS ABOUT TO DROP US OVER THIS, AND THE PANE GOES WITH THE SESSION - SO IT IS KEPT
        //FOR THE Quit THAT FOLLOWS AND SAID ON THE CONNECT SCREEN, WHICH IS WHERE IT WILL BE READ
        ClientEvent::IncompatibleVersion { client_version: version, server_version } =>
        {
            *state.disconnect_reason.lock().unwrap() = Some(tr!("event.incompatible_version", version, server_version));
        },

        ClientEvent::VersionMismatch { client_version: version, server_version } =>
        {
            say(app, ChatMessage::notice(tr!("event.version_mismatch", client_version = version, server_version)));
        },

        ClientEvent::UnsafeVersion { newer_versions, current_version: version, newest_version } =>
        {
            say(app, ChatMessage::notice(trn!("event.unsafe_version", newer_versions, current_version = version, newest_version)));
        },

        ClientEvent::VersionFailed =>
        {
            say(app, ChatMessage::notice(tr!("event.version_failed")));
        },

        //THE SOCKET IS GONE, BUT THE APP IS NOT: THE CONNECT BOX COMES BACK SO ANOTHER SERVER (OR THE
        //SAME ONE AGAIN) IS ONE ENTER AWAY. A DISCONNECT THE USER ASKED FOR ARRIVES WITHOUT A REASON,
        //SO THE BOX COMES BACK WITHOUT AN ERROR OVER IT
        //A SERVER THAT SAID SO IS NOT ONE TO DIAL BACK, WHICH IS WHAT said CARRIES: A GRACEFUL CLOSE IS
        //AN ANSWER AND NOT A DROPPED LINE (tui/event.rs HANDS THE SAME THING TO reconnect.forget)
        ClientEvent::Quit { graceful: said } =>
        {
            emit(app, UiEvent::Disconnected
            {
                reason: match state.leaving.load(Ordering::Relaxed)
                {
                    true => None,
                    false => Some(state.disconnect_reason.lock().unwrap().take()
                        .unwrap_or_else(|| tr!("event.server_quit"))),
                },

                said,
            });
        },
    }
}

//DRAINS ONE SESSION'S EVENTS. THE LOOP ENDS WHEN THE LISTENING TASK DROPS ITS SENDER, WHICH IS ALSO
//WHERE THE WRITE HALF STOPS BEING WORTH KEEPING AROUND.
//A SESSION THAT HAS BEEN REPLACED GOES QUIET INSTEAD OF FINISHING: ITS LAST EVENTS (AND ITS CLEANUP)
//WOULD OTHERWISE LAND ON THE CONNECTION THAT TOOK ITS PLACE - AN UPLOAD STILL HOLDING A SENDER IS
//ENOUGH TO KEEP AN OLD PUMP RUNNING WELL PAST THE SOCKET IT BELONGED TO
pub(crate) async fn pump_events(app: AppHandle, mut rx: Receiver<ClientEvent>, session: u64)
{
    while let Some(event) = rx.recv().await
    {
        if app.state::<AppState>().session.load(Ordering::Relaxed) != session { return }

        handle_event(&app, event).await;
    }

    let state = app.state::<AppState>();

    if state.session.load(Ordering::Relaxed) != session { return }

    *state.write_stream.lock().await = None;
    *state.role.lock().unwrap() = Role::default();
    state.tofu_reply.lock().unwrap().take();
    state.events.lock().unwrap().take();
    state.disconnect_reason.lock().unwrap().take();
    state.voice_enabled.store(false, Ordering::Relaxed);
    state.voice_roster.lock().unwrap().clear();
    state.voice_activity.lock().unwrap().clear();
    state.screen_channel.lock().unwrap().take();
    state.forget_requests();

    reset_session();
}

//A TRANSFER STARTING (tui/state.rs::push_transfer)
fn transfer(app: &AppHandle, uid: u64, filename: String, total: u64, upload: bool, image: bool)
{
    app.state::<AppState>().transfers.lock().unwrap().insert(uid, (total, 0));

    //A CUT AVATAR IS NAMED AFTER ITS HASH, AND SO IS THE SERVER'S ICON
    let cut = upload && filename.starts_with(consts::AVATAR_TEMP_PREFIX);
    let icon = cut && app.state::<AppState>().icon_cut.lock().unwrap().as_deref() == Some(filename.as_str());

    emit(app, UiEvent::Transfer { transfer: TransferInfo { uid: uid.to_string(), filename, total, upload, image, avatar: cut && !icon, icon } });
}

//AND ENDING, WELL OR NOT
fn transfer_done(app: &AppHandle, state: &AppState, uid: u64, ok: bool)
{
    if state.transfers.lock().unwrap().remove(&uid).is_none() { return }

    emit(app, UiEvent::TransferDone { uid: uid.to_string(), ok });
}

//HOW FAR ALONG, IN WHOLE PERCENT (tui/state.rs::percent)
fn percent(done: u64, total: u64) -> u64
{
    match total
    {
        0 => 100,
        total => (done.min(total) * 100) / total,
    }
}

//A BLOCK'S TITLE, ITS TRAILING COLON OFF
fn heading(title: String) -> String
{
    title.trim_end_matches([':', '：']).to_owned()
}

//WHETHER A NAME THE SERVER BROADCAST IS OUR OWN. THE SHARE NOTIFICATIONS GO TO THE WHOLE SERVER, AND
//WHAT WE DID OURSELVES WAS ALREADY SAID BY THE EVENT THAT ANSWERED THE COMMAND - SO OUR OWN NAME IS
//WHAT THEY ARE FILTERED ON, EXACTLY AS tui/event.rs FILTERS THEM
fn is_us(state: &AppState, username: &str) -> bool
{
    *state.username.lock().unwrap() == username
}

//PUBLIC
//THE client.toml KEYS THAT CHANGE HOW THE PANE LOOKS. THE TUI READS THEM ON EVERY REDRAW; HERE
//THEY ARE HANDED OVER ONCE, WHICH IS AS OFTEN AS THEY CAN CHANGE WITHOUT A COMMAND OF OUR OWN
