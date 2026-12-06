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

use serde::{ Serialize, Deserialize };

use why2_chat::
{
    options,
    role::Role,
    network::codes::{ MessageColors, Device, UserProfile, VoiceNote },
};


pub(crate) type SettingsKey = (&'static str, &'static str, &'static str, ClientKind);


#[derive(Serialize, Clone)]
pub(crate) struct ChatMessage
{
    pub(crate) kind: MessageKind,
    pub(crate) prefix: Option<String>, //THE DIM "[server]" THE TUI PUTS IN FRONT OF ITS OWN NARRATION
    pub(crate) username: String,
    pub(crate) text: String,
    pub(crate) id: Option<usize>,
    pub(crate) message_id: Option<u64>, //THE SERVER'S ID, WHAT /delete TAKES
    pub(crate) timestamp: Option<u64>,  //WHEN THE SERVER SAW IT, UNIX SECONDS
    pub(crate) username_color: Option<u8>,
    pub(crate) message_color: Option<u8>,
    pub(crate) webhook: bool,
    pub(crate) direct: Option<DirectPeer>, //SET ON A PRIVATE MESSAGE, AND ON NOTHING ELSE
    pub(crate) image: Option<MessageImage>, //SET ON A LINE THAT IS A PICTURE, AND ON NOTHING ELSE
    pub(crate) voice: Option<MessageVoice>, //A VOICE MESSAGE
    pub(crate) reply: Option<u64>,          //THE MESSAGE IT ANSWERS
    pub(crate) hearts: Vec<String>,         //WHO HEARTED IT
    pub(crate) edited: bool,                //REWORDED SINCE SENT
    pub(crate) pinned: bool,                //PINNED BY A MODERATOR
}

//A PICTURE SOMEBODY SENT. IT IS A LINE THEY SAID LIKE ANY OTHER - THEIR NAME, THEIR FACE - WITH THE
//PICTURE WHERE THE TEXT WOULD BE. WHAT ARRIVED WITH ITS OWN BYTES CARRIES source AND NOTHING ELSE; ONE
//THAT WAS ONLY NAMED CARRIES hash, AND NOTHING IS FETCHED UNTIL SOMEBODY ASKS TO SEE IT (request_image) -
//UNLESS IT IS ALREADY ON ITS WAY OR IN THE CACHE, WHICH IS WHAT state SAYS
#[derive(Serialize, Clone)]
pub(crate) struct MessageImage
{
    pub(crate) filename: String,
    pub(crate) hash: Option<String>,   //THE CONTENT HASH AS HEX - WHAT PacketCode::ImageData IS ASKED WITH
    pub(crate) source: Option<String>, //THE PICTURE ITSELF, AS A data: URL
    pub(crate) state: PictureState,    //WHAT THE CAPTION OFFERS WHILE THERE IS NO PICTURE UNDER IT
    pub(crate) width: u32,
    pub(crate) height: u32,
}

//A VOICE MESSAGE'S CLIP
#[derive(Serialize, Clone)]
pub(crate) struct MessageVoice
{
    pub(crate) hash: String,  //CONTENT HASH AS HEX
    pub(crate) duration: u32, //MS, THE SERVER'S MEASUREMENT
}

//THE SERVER'S ICON AT ONE SIZE
#[derive(Serialize, Clone)]
pub(crate) struct IconSource
{
    pub(crate) size: u32,
    pub(crate) source: String, //A data: URL
}

//WHAT THIS PLATFORM CAN DO WITH A PICTURE SOMEBODY IS KEEPING: WHETHER THERE IS A CLIPBOARD THAT TAKES
//PIXELS, AND WHETHER THERE IS A FILE DIALOG TO ASK WHERE WITH. THE MENU IS DRAWN FROM THE FIRST AND THE
//SAVE PATH FROM THE SECOND, AND ON A PHONE BOTH ARE false
#[derive(Serialize, Clone, Copy)]
pub(crate) struct PictureActions
{
    pub(crate) copy: bool,
    pub(crate) ask: bool,
}

//WHO A PRIVATE MESSAGE IS *WITH*, WHICH IS THE OTHER PERSON WHICHEVER WAY IT WENT: THE SERVER NAMES THE
//SENDER ON ONE THAT ARRIVED AND THE RECIPIENT ON THE ECHO OF ONE WE SENT. A PM IS NOT A LINE OF WHATEVER
//CHANNEL HAPPENED TO BE OPEN WHEN IT LANDED - IT IS A CONVERSATION, AND THIS IS WHICH ONE
#[derive(Serialize, Clone)]
pub(crate) struct DirectPeer
{
    pub(crate) persistent: bool,
    pub(crate) username: String,
    pub(crate) outgoing: bool, //OURS TO THEM RATHER THAN THEIRS TO US - THE ECHO NAMES NOBODY BUT THE OTHER END
}

//ONE ROW OF A LIST BLOCK. THE TUI PRINTS /list AND THE BAN LIST INTO THE PANE AS TREES RATHER THAN INTO
//A WINDOW OF THEIR OWN, SO THE ROWS ARRIVE FLAT AND THE BRANCH GLYPHS ARE DRAWN FROM depth
#[derive(Serialize, Clone)]
pub(crate) struct BlockRow
{
    pub(crate) depth: u8,
    pub(crate) id: Option<usize>,
    pub(crate) text: String,
    pub(crate) note: Option<String>,             //A DIM TRAILING COLUMN - A CHANNEL, A DESCRIPTION
    pub(crate) color: Option<u8>,                //THE NAME'S OWN COLOR, WHERE THE ROW IS A PERSON
    pub(crate) device: Option<String>,           //AND WHAT THEY ARE ON, WHERE THEY SHARE IT
    pub(crate) accent: bool,
}

//OUR OWN SHARE AS IT STANDS. THE MONITOR IS PICKED ON THIS MACHINE AND NEVER LEAVES IT - THE SERVER ONLY
//EVER KNOWS *THAT* WE ARE SHARING, SO THE NAME IS WORTH SAYING BACK TO THE ONE PERSON WHO CAN SEE IT
#[derive(Serialize, Clone)]
pub(crate) struct ScreenState
{
    pub(crate) sharing: bool,
    pub(crate) monitor: Option<String>,
    pub(crate) sound: bool, //SHARING ITS SOUND
}

//ONE USER WHOSE SCREEN IS UP. THE LIST IS ASKED FOR AND NEVER PUSHED - THE SERVER ANSWERS /screens AND
//SAYS NOTHING WHEN SOMEBODY STARTS, SO IT IS A PHOTOGRAPH THE WAY THE FILE LIST IS
#[derive(Serialize, Clone)]
pub(crate) struct ScreenUserInfo
{
    pub(crate) id: usize,
    pub(crate) username: String,
}

//ONE FILE SOMEBODY HAS UP, AND EVERYTHING /download NEEDS TO FETCH IT. THE PROTOCOL CARRIES NOTHING ELSE
//ABOUT A FILE - NO SIZE, NO TIME - SO THE NAME IS THE WHOLE OF WHAT THERE IS TO SHOW
#[derive(Serialize, Clone)]
pub(crate) struct FileInfo
{
    pub(crate) id: usize,
    pub(crate) name: String,
}

//THE FILES OF ONE USER. THE TUI PRINTS THIS AS A TREE BECAUSE A TERMINAL HAS GLYPHS AND NOT ROWS; HERE
//THE OWNER IS A HEADING AND THEIR FILES ARE A LIST UNDER IT
#[derive(Serialize, Clone)]
pub(crate) struct FileOwnerInfo
{
    pub(crate) id: usize,
    pub(crate) username: String,
    pub(crate) files: Vec<FileInfo>,
}

//ONE USER'S PROFILE
#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct ProfileInfo
{
    pub(crate) username: String,
    pub(crate) bio: String,
    pub(crate) pronouns: String,
    pub(crate) website: String,
    pub(crate) status: String,
    pub(crate) online_status: bool,
    pub(crate) avatar: Option<String>, //HASH AS HEX

    #[serde(default)]
    pub(crate) role: String,
}

//ONE FILE ON ITS WAY
#[derive(Serialize, Clone)]
pub(crate) struct TransferInfo
{
    pub(crate) uid: String, //TEXT, JS LOSES u64
    pub(crate) filename: String,
    pub(crate) total: u64,
    pub(crate) upload: bool,
    pub(crate) image: bool,
    pub(crate) avatar: bool,
    pub(crate) icon: bool, //THE SERVER'S PICTURE
}

#[derive(Serialize, Clone)]
pub(crate) struct OnlineUserInfo
{
    pub(crate) username: String,
    pub(crate) username_color: Option<u8>,
    pub(crate) id: usize,
    pub(crate) channel: Option<String>,
    pub(crate) device: Option<String>, //WHAT THEY ARE ON, WHERE THEY SHARE IT
    pub(crate) role: String,
    pub(crate) rank: u8, //THE ROLE'S PLACE, LOWEST FIRST
}

//A REGISTERED USER NOBODY IS CONNECTED AS. THE SERVER SENDS THEM ONLY WHERE show_offline_users SAYS SO,
//WHICH IS WHY THE WHOLE LIST IS AN Option AND NOT AN EMPTY ONE - A SERVER THAT KEEPS THEM TO ITSELF HAS
//NO SUCH PANEL RATHER THAN AN EMPTY ONE
#[derive(Serialize, Clone)]
pub(crate) struct OfflineUserInfo
{
    pub(crate) id: usize,
    pub(crate) username: String,
    pub(crate) username_color: Option<u8>,
    pub(crate) role: String,
    pub(crate) rank: u8,
}

#[derive(Serialize, Clone)]
pub(crate) struct ClientConfig
{
    pub(crate) show_id: bool,
    pub(crate) show_message_ids: bool,
    pub(crate) auto_load_voice: bool,
    pub(crate) auto_show_images: bool,
    pub(crate) show_timestamps: bool,
    pub(crate) disable_colors: bool,
    pub(crate) render_math: bool,
    pub(crate) media_volume: u32,
    pub(crate) output_volume: u32,
    pub(crate) media_normalisation: bool,
}

#[derive(Serialize, Clone)]
pub(crate) struct CommandArgInfo
{
    pub(crate) name: String,
    pub(crate) description: String,
    pub(crate) required: bool,

    //THE NAME OF THE SET THIS PARAMETER ACCEPTS, WHERE IT HAS A CLOSED ONE - THE PALETTE ASKS FOR THE
    //ANSWERS THEMSELVES SEPARATELY, BECAUSE SOME OF THEM ARE ONLY KNOWN AT THE MOMENT THEY ARE NEEDED
    pub(crate) values: String,
}

#[derive(Serialize, Clone)]
pub(crate) struct SubcommandInfo
{
    pub(crate) name: String,
    pub(crate) triggers: Vec<String>,
    pub(crate) description: String,
    pub(crate) args: Vec<CommandArgInfo>,
}

#[derive(Serialize, Clone)]
pub(crate) struct CommandInfo
{
    pub(crate) name: String,
    pub(crate) triggers: Vec<String>, //EVERY WORD THAT GETS HERE - THE PALETTE MATCHES ON ALL OF THEM, THE WAY THE TUI DOES
    pub(crate) description: String,
    pub(crate) args: Vec<CommandArgInfo>,
    pub(crate) subcommands: Vec<SubcommandInfo>, //EMPTY UNLESS THE COMMAND IS A DOORWAY TO ACTIONS
}

//ONE ROW OF client.toml THE BOX LETS THE USER TURN OVER. EVERY ONE OF THEM IS A TOGGLE HERE, AND EVERY
//ONE IS WRITTEN THROUGH THE MOMENT IT IS FLIPPED - THIS CONFIG IS OURS, UNLIKE THE SERVER'S
#[derive(Serialize, Clone)]
pub(crate) struct ClientSetting
{
    pub(crate) label: String,
    pub(crate) key: String,
    pub(crate) section: String,
    pub(crate) value: ClientValue,
}

//ONE USER OF THE CALL, AS THE Voice PANEL DRAWS THEM. muted IS OURS AND NOT THE SERVER'S - THE CRATE
//KEEPS THE MUTED SET IN ITS OWN GLOBALS, AND IS ALSO WHERE A MUTED USER'S AUDIO IS DROPPED
#[derive(Serialize, Clone)]
pub(crate) struct VoiceUserInfo
{
    pub(crate) id: usize,
    pub(crate) username: String,
    pub(crate) speaking: bool,

    //THEIR PING, AND None WHILE WE ARE NOT RECEIVING THEM - A ROSTER ENTRY WE HAVE NO STREAM FOR IS IN
    //VOICE ALL THE SAME, WE SIMPLY HAVE NO PING FOR THEM, AND 0ms WOULD BE A LIE RATHER THAN A BLANK
    pub(crate) latency: Option<u128>,
    pub(crate) local: bool, //US - THE ONE ROW WITH NO LATENCY TO SHOW, AND THE ONE /mute TAKES NO ID FOR
    pub(crate) muted: bool,
    pub(crate) mic_muted: bool,
}

//THE WHOLE OF WHAT THE WINDOW KNOWS ABOUT THE CALL, SENT AS ONE - THE ROSTER, THE MICROPHONE AND WHETHER
//THERE IS A CALL AT ALL MOVE INDEPENDENTLY, AND A PANEL DRAWN FROM HALF OF THEM WOULD LIE ABOUT THE REST
#[derive(Serialize, Clone)]
pub(crate) struct VoiceState
{
    pub(crate) enabled: bool,
    pub(crate) mic: bool, //THE CAPTURE CALLBACK TREATS 0% AS OFF, SO THE STATUS ROW HAD BETTER AGREE
    pub(crate) users: Vec<VoiceUserInfo>,

    //WHETHER THE CALL IS ON THE LOUD SPEAKER OR ON THE QUIET ONE, AND None WHERE THERE IS NO SUCH
    //QUESTION - A MACHINE WITH ONE PAIR OF SPEAKERS HAS NOTHING TO PICK BETWEEN, AND DRAWS NO BUTTON
    pub(crate) speaker: Option<bool>,
}

//ONE DEVICE AS THE PICKER SHOWS IT. THE id IS WHAT client.toml HOLDS AND WHAT THE VOICE CLIENT OPENS -
//THE label IS DISPLAY ONLY, AND IS NOT UNIQUE (ALSA HANDS OUT THE SAME DESCRIPTION TO SEVERAL PCMs)
#[derive(Serialize, Clone)]
pub(crate) struct AudioDeviceInfo
{
    pub(crate) id: String,
    pub(crate) label: String,
}

//ONE ANSWER A Choice ROW OFFERS. IT IS THE SHAPE A DEVICE HAS, AND DELIBERATELY SO - THE PICKER IN THE
//WINDOW IS ONE LIST OF id/label PAIRS AND DOES NOT CARE WHICH KIND OF ROW OPENED IT
#[derive(Serialize, Clone)]
pub(crate) struct ChoiceOption
{
    pub(crate) id: String,
    pub(crate) label: String,
}

#[derive(Serialize, Clone, Default)]
pub(crate) struct AudioDevices
{
    pub(crate) input: Vec<AudioDeviceInfo>,
    pub(crate) output: Vec<AudioDeviceInfo>,
}

//ONE ROW OF server.toml, BOTH WAYS: THE SERVER SENDS ITS WHOLE CONFIG THIS WAY, AND A SAVE SENDS BACK
//THE ONES THAT WERE EDITED. NOTHING HERE NAMES A KEY - A KEY ADDED TO server.toml NEEDS NO CHANGE HERE
#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct SettingRow
{
    pub(crate) key: String,
    pub(crate) value: SettingValueInfo,
    pub(crate) section: String,     //THE '# Network' HEADING THE KEY SITS UNDER
    pub(crate) description: String, //THE TRAILING COMMENT ON THE KEY'S OWN LINE
    pub(crate) restart: bool,       //STORED LIKE ANY OTHER, BUT THE RUNNING SERVER KEEPS USING WHAT IT READ AT STARTUP
}

//THE THREE DATATYPES THE SERVER'S CONFIG UNDERSTANDS, TAGGED THE WAY EVERY OTHER ENUM HERE IS
#[derive(Serialize, Deserialize, Clone)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub(crate) enum SettingValueInfo
{
    Toggle(bool),
    Number(i64),
    Text(String),
}

//ONE ANSWER A PARAMETER ACCEPTS. A COLOR CARRIES ITS OWN CODE ALONG, SO THE ROW CAN BE PAINTED IN IT -
//A NAME OUT OF A VOCABULARY NOBODY HAS SEEN IS STILL A GUESS
#[derive(Serialize, Clone)]
pub(crate) struct VocabularyValue
{
    pub(crate) value: String,
    pub(crate) color: Option<u8>,
}

//ENUMS
//WHAT THERE IS TO DRAW UNDER A CAPTION WHILE THE PICTURE ITSELF IS NOT HERE. absent CARRIES THE BUTTON,
//waiting IS ONE ALREADY ASKED FOR, AND deferred IS ONE LOADED WHEN IT IS LOOKED AT (tui/state.rs::Picture)
#[derive(Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PictureState
{
    Absent,
    Gone,
    Deferred,
    Waiting,
}

//WHAT KIND OF ANSWER ONE OF OUR OWN KEYS TAKES. THIS IS THE TABLE'S SIDE OF IT - THE VALUE THE KEY
//ACTUALLY HOLDS IS READ OUT OF THE CONFIG AND HANDED OVER AS A ClientValue
#[derive(Clone, Copy)]
pub(crate) enum ClientKind
{
    Toggle { invert: bool }, //invert IS FOR A KEY PHRASED AS A NEGATIVE - disable_colors
    Choice,                  //ONE OF A LIST THE BRIDGE BUILDS - THE SERVER TO OPEN ON
    Language,                //THE CRATE'S language KEY
    Own,                     //A TOGGLE KEPT IN OUR OWN FILE
    #[cfg(voice)] Volume,
    #[cfg(voice)] Device { input: bool },
}

//AND WHAT IT HOLDS RIGHT NOW. A VOLUME CARRIES THE RANGE IT LIVES IN ALONG WITH IT, SO THE BAR IN THE
//WINDOW IS DRAWN AGAINST THE VOICE CLIENT'S OWN CEILING RATHER THAN A NUMBER COPIED OVER THERE
#[derive(Serialize, Clone)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub(crate) enum ClientValue
{
    Toggle(bool), //WHAT THE ROW SAYS, WHICH IS NOT ALWAYS WHAT THE KEY HOLDS

    //THE ANSWERS COME WITH THE ROW RATHER THAN BEING ENUMERATED BESIDE IT THE WAY THE DEVICES ARE: THIS
    //LIST IS THE SERVER LIST, WHICH IS OURS AND IS READ OFF THE DISK IN THE SAME BREATH AS THE VALUE
    Choice { id: String, options: Vec<ChoiceOption>, none: bool }, //EMPTY ID = NONE, WHERE none SAYS THERE IS ONE

    #[cfg(voice)] Volume { percent: u32, max: u32, step: u32 },
    #[cfg(voice)] Device { id: String, input: bool }, //EMPTY ID = WHATEVER THE SYSTEM PICKS
}

//WHAT AN /account FORM DOES
#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AccountAction
{
    Passwd,
    Rename,
    Delete,
}

#[derive(Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub(crate) enum MessageKind
{
    User,    //SOMEBODY SAID SOMETHING
    Private, //A PRIVATE MESSAGE, EITHER WAY
    Plain,   //A LINE THE CLIENT WROTE FOR ITSELF - THE TUI'S push_text, IN THE BASE FOREGROUND
    System,  //SOMETHING GOING QUIETLY AWAY: A LEAVE, A CALL ENDING - theme::DIM
    Notice,  //SOMETHING WORTH READING TWICE
    Ok,      //SOMETHING WENT RIGHT
    Error,   //SOMETHING WENT WRONG
    Title,   //A HEADING OVER WHAT FOLLOWS IT
}

//WHAT THE BRIDGE TELLS THE WEBVIEW. SERDE TAGS IT ADJACENTLY, SO EVERY PAYLOAD ARRIVES AS
//{ "event": "<name>", "data": { .. } } AND THE FRONTEND SWITCHES ON ONE FIELD INSTEAD OF
//PICKING TAGGED STRINGS APART - THE OLD "Tag:value" ENCODING BROKE ON EVERY COLON IT MET
#[derive(Serialize, Clone)]
#[serde(tag = "event", content = "data", rename_all = "snake_case")]
pub(crate) enum UiEvent
{
    Connected { server: String },                                 //THE HANDSHAKE IS DONE
    RequestUsername { registration: bool, min: u64, max: u64 },   //PICK A USERNAME
    RequestPassword { register: bool },                           //LOG IN OR REGISTER
    UsernameRejected,                                             //TRY ANOTHER ONE
    PasswordRejected { min: u64 },                                //TRY A LONGER ONE
    Authenticated { role: String },                               //WE ARE IN
    Role { role: String, rank: u8, username: String },            //A ROLE WAS SET, ON ANYBODY
    Message { message: ChatMessage, channel: Option<String> },    //ONE LINE FOR A PANE (None = THE CURRENT ONE)
    Deleted { message_id: u64 },                                  //A STORED MESSAGE WENT
    Hearts { message_id: u64, hearts: Vec<String> },              //A MESSAGE'S HEARTS CHANGED
    ListHearts { message_id: u64 },                               //  /hearts - WHO HEARTED ONE
    Edited { message_id: u64, text: String },                     //A STORED MESSAGE WAS REWORDED
    Pinned { message_id: u64, pinned: bool },                     //A STORED MESSAGE WAS PINNED OR UNPINNED
    Pins { messages: Vec<ChatMessage> },                          //  /pins - EVERY PINNED MESSAGE
    History { messages: Vec<ChatMessage>, start: u64, more: bool, older: bool }, //ONE PAGE OF THE LOBBY'S HISTORY
    PrivateHistory { messages: Vec<ChatMessage>, start: u64, more: bool, older: bool },
    PrivateUnread { next: u64, senders: Vec<(String, u64, u64)> },
    OpenDirect { username: String },
    Typing { username: String, ttl: u64 },                        //SOMEBODY HERE IS WRITING
    Profile { profile: ProfileInfo, own: bool, open: bool, saved: bool }, //A PROFILE CAME BACK
    ProfilesDisabled,                                             //THE SERVER KEEPS NONE
    Transfer { transfer: TransferInfo },                          //A TRANSFER STARTED
    TransferProgress { uid: String, done: u64 },                  //AND MOVED
    TransferDone { uid: String, ok: bool },                       //AND ENDED
    ImageData { hash: String, image: Option<MessageImage> },      //A CAPTION'S PICTURE, ASKED FOR (None = IT IS GONE)
    VoiceWaveform { hash: String, waveform: Option<Vec<u8>> },    //A CLIP'S BARS (None = IT IS GONE)
    Playback { hash: Option<String>, ms: u32, loading: bool },    //WHAT PLAYS, AND HOW FAR IN
    Recording { ms: Option<u32> },                                //OUR RECORDING (None = NONE)
    StopMedia,
    PlayVoice { message_id: u64 },                                //  /play ID
    Popup { text: String },                                       //A TOAST, GONE IN A MOMENT
    Locale { locale: crate::i18n::LocaleInfo },                   //THE LANGUAGE CHANGED
    OwnColors { username_color: Option<u8>, message_color: Option<u8> }, //WHAT THE SERVER HOLDS FOR US
    ServerIcon { hash: Option<String> },                          //THE SERVER'S PICTURE, BY HASH
    ServerIconImage { hash: String, sources: Vec<IconSource> },   //AND THE PICTURE, AT EVERY SIZE
    TofuPrompt                                                    //THE SESSION IS PARKED ON THIS ANSWER
    {
        host: String,
        hash: String,
        pinned: Option<String>,
        mismatch: bool,
    },
    //THE ROSTER BEHIND THE SIDEBAR, AND THE REGISTERED USERS NOBODY IS CONNECTED AS (None = NOT OFFERED)
    Users { users: Vec<OnlineUserInfo>, offline: Option<Vec<OfflineUserInfo>> },
    UserJoined { user: OnlineUserInfo },                          //ADD ONE ROW WITHOUT ASKING AGAIN
    UserBanned { username: String },
    UserLeft { id: usize, registered: bool },                     //DROP ONE ROW (registered = THE ACCOUNT STAYS)
    Block { title: String, rows: Vec<BlockRow> },                 //A TREE FOR THE PANE - /list, BANS
    Files { owners: Vec<FileOwnerInfo> },                         //WHAT IS UP FOR DOWNLOAD, AS A LIST
    Screen { screen: ScreenState },                               //OUR OWN SHARE, WHOLE
    Screens { users: Vec<ScreenUserInfo> },                       //WHO ELSE IS SHARING, AS OF WHEN IT WAS ASKED
    Watching { username: Option<String> },                        //WHOSE SCREEN THE PANE IS DRAWING, IF ANY
    ScreenMuted { muted: bool },                                  //THE WATCHED SHARE'S SOUND MUTED
    OpenSettings,                                                 //  /settings - OUR OWN CONFIG, NOT THE SERVER'S
    OpenAccount { action: AccountAction },                        //  /account - THE FORM FOR ONE ACTION
    Passwd { ok: bool },                                          //A PASSWORD CHANGE ANSWERED
    AccountRenameResult { username: Option<String> },
    UserRenamed { previous: String, username: String },
    AccountDeleted { ok: bool },                                  //AN ACCOUNT DELETION ANSWERED
    ClientSettings { settings: Vec<ClientSetting> },              //OUR OWN ROWS AGAIN, WHEN SOMETHING ELSE MOVED THEM
    Voice { voice: VoiceState },                                  //THE CALL, WHOLE - THE PANEL DRAWS ITSELF FROM IT
    ServerSettings { settings: Vec<SettingRow>, saved: bool },     //server.toml, EITHER ASKED FOR OR JUST STORED
    ChannelChanged { channel: Option<String> },                   //WE SWITCHED CHANNEL
    ChannelCreated { name: String },                              //SOMEBODY OPENED ONE
    ChannelDestroyed { name: String },                            //THE LAST ONE LEFT IT
    Disconnected { reason: Option<String>, said: bool },          //THE SOCKET IS GONE (said = THE SERVER CLOSED IT)
}

//IMPLEMENTATIONS
// Private IDs start at 2^63 on the wire, outside JavaScript's exact integer range.
const UI_PRIVATE_ID: u64 = 1 << 52;

pub(crate) fn ui_message_id(id: u64) -> u64
{
    let private = why2_chat::consts::PRIVATE_MESSAGE_ID;
    if id >= private { UI_PRIVATE_ID + (id - private) } else { id }
}

pub(crate) fn wire_private_id(id: u64) -> Result<u64, String>
{
    let offset = id.checked_sub(UI_PRIVATE_ID).filter(|offset| *offset < UI_PRIVATE_ID)
        .ok_or_else(|| crate::tr!("bridge.invalid_usage"))?;
    Ok(why2_chat::consts::PRIVATE_MESSAGE_ID + offset)
}

impl ChatMessage
{
    pub(crate) fn new(kind: MessageKind, username: impl Into<String>, text: impl Into<String>) -> Self
    {
        Self
        {
            kind,
            prefix: None,
            username: username.into(),
            text: text.into(),
            id: None,
            message_id: None,
            timestamp: None,
            username_color: None,
            message_color: None,
            webhook: false,
            direct: None,
            image: None,
            voice: None,
            reply: None,
            hearts: Vec::new(),
            edited: false,
            pinned: false,
        }
    }

    pub(crate) fn from_webhook(mut self, webhook: bool) -> Self
    {
        self.webhook = webhook;
        // WHY2 prefixes live authors for older clients. History already carries the bare name.
        if webhook
        {
            if let Some(name) = self.username.strip_prefix("[Webhook] ")
            {
                self.username = name.to_owned();
            }
        }

        self
    }

    //THE FIVE LINES NOBODY SAID, ONE PER STYLE THE TUI HAS - AND NONE OF THEM STAMPS ITSELF. WHAT IS
    //LIGHT AND WHAT IS DIM IS ONE QUESTION AND THE [server] IN FRONT IS ANOTHER, SO THE STAMP IS ASKED
    //FOR WHERE THE LINE IS WRITTEN: IT IS ON WHAT THE SERVER TOLD THE WHOLE ROOM AND ON NOTHING ELSE
    pub(crate) fn plain(text: impl Into<String>) -> Self { Self::new(MessageKind::Plain, "", text) }

    pub(crate) fn system(text: impl Into<String>) -> Self { Self::new(MessageKind::System, "", text) }

    pub(crate) fn notice(text: impl Into<String>) -> Self { Self::new(MessageKind::Notice, "", text) }

    pub(crate) fn ok(text: impl Into<String>) -> Self { Self::new(MessageKind::Ok, "", text) }

    pub(crate) fn error(text: impl Into<String>) -> Self { Self::new(MessageKind::Error, "", text) }

    pub(crate) fn title(text: impl Into<String>) -> Self { Self::new(MessageKind::Title, "", text) }

    //THE SERVER'S OWN NAME IN FRONT OF THE LINE, THE WAY THE TUI STAMPS EVERYTHING IT SAYS FOR ITSELF
    pub(crate) fn from_server(mut self) -> Self
    {
        self.prefix = Some(format!("[{}]", options::get_server_username()));
        self
    }

    pub(crate) fn colored(mut self, colors: MessageColors) -> Self
    {
        self.username_color = colors.username_color;
        self.message_color = colors.message_color;
        self
    }

    //THE SENDER'S COLOR AND NOTHING ELSE. A PICTURE LINE'S TEXT IS THE FILENAME, WHICH IS THIS CLIENT'S
    //OWN WORDING RATHER THAN SOMETHING THE SENDER TYPED - SO THERE IS NO MESSAGE COLOR TO KEEP, AND THE
    //NAME OVER A PICTURE IS PAINTED THE WAY THE NAME OVER A MESSAGE IS
    pub(crate) fn named(mut self, color: Option<u8>) -> Self
    {
        self.username_color = color;
        self
    }

    //THE LINE IS A PICTURE. THE TEXT STAYS THE FILENAME, WHICH IS WHAT THE CAPTION SAYS AND WHAT THE
    //TUI PUTS IN ITS OWN LINE - THE WINDOW HAS SOMEWHERE TO DRAW THE PICTURE, AND THE TUI DOES NOT
    pub(crate) fn picture(mut self, image: MessageImage) -> Self
    {
        self.image = Some(image);
        self
    }

    pub(crate) fn spoken(mut self, voice: &VoiceNote) -> Self //THE LINE IS A VOICE MESSAGE
    {
        self.voice = Some(MessageVoice::new(voice));
        self
    }

    pub(crate) fn direct(mut self, peer: DirectPeer) -> Self
    {
        self.direct = Some(peer);
        self
    }

    pub(crate) fn with_id(mut self, id: usize) -> Self
    {
        self.id = Some(id);
        self
    }

    pub(crate) fn with_message_id(mut self, message_id: u64) -> Self
    {
        self.message_id = Some(ui_message_id(message_id));
        self
    }

    pub(crate) fn at(mut self, timestamp: Option<u64>) -> Self
    {
        self.timestamp = timestamp;
        self
    }

    pub(crate) fn replying(mut self, reply: Option<u64>) -> Self
    {
        self.reply = reply.map(ui_message_id);
        self
    }

    pub(crate) fn hearted(mut self, hearts: Vec<String>) -> Self
    {
        self.hearts = hearts;
        self
    }

    pub(crate) fn reworded(mut self, edited: bool) -> Self
    {
        self.edited = edited;
        self
    }

    pub(crate) fn pinned(mut self, pinned: bool) -> Self
    {
        self.pinned = pinned;
        self
    }
}

impl MessageVoice
{
    pub(crate) fn new(voice: &VoiceNote) -> Self
    {
        Self { hash: crate::picture::hex(&voice.hash), duration: voice.duration }
    }
}

impl ProfileInfo
{
    pub(crate) fn new(username: String, profile: UserProfile) -> Self
    {
        let UserProfile { bio, pronouns, website, status, online_status, avatar, role } = profile;

        Self { username, bio, pronouns, website, status, online_status, avatar: avatar.as_ref().map(crate::picture::hex), role: role.to_string() }
    }
}

//FUNCTIONS
pub(crate) fn rank(role: Role) -> u8 //LOWEST FIRST
{
    role as u8
}

//HOW A SHARED DEVICE IS NAMED, WORD FOR WORD WITH tui/mod.rs::device_label
pub(crate) fn device_label(device: &Device) -> &'static str
{
    match device
    {
        Device::TUI => "tui",
        Device::Desktop => "desktop",
        Device::Phone => "phone",
    }
}

#[cfg(test)]
mod tests
{
    use super::{ ui_message_id, wire_private_id };
    use why2_chat::consts::PRIVATE_MESSAGE_ID;

    #[test]
    fn adjacent_private_ids_round_trip_through_webview_numbers()
    {
        let first = ui_message_id(PRIVATE_MESSAGE_ID);
        let second = ui_message_id(PRIVATE_MESSAGE_ID + 1);
        assert_eq!((second as f64 - first as f64) as u64, 1);
        assert_eq!(wire_private_id(first).unwrap(), PRIVATE_MESSAGE_ID);
        assert_eq!(wire_private_id(second).unwrap(), PRIVATE_MESSAGE_ID + 1);
        assert_eq!(ui_message_id(42), 42);
        assert!(wire_private_id(42).is_err());
    }
}
