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

#[cfg(voice)]
use tokio::task;

use tauri::{ AppHandle, State };

use why2_chat::
{
    config,
    network::codes::{ PacketCode, ServerSetting, SettingValue },
};

//THE CALL AND THE SCREEN SHARE, WHICH THE ANDROID BUILD IS COMPILED WITHOUT - why2-chat IS PULLED IN
//THERE WITHOUT client_voice/client_screen, SO THESE MODULES DO NOT EXIST TO BE NAMED
#[cfg(voice)]
use why2_chat::network::voice::{ consts as voice_consts, client::{ self as voice, options as voice_options } };

#[cfg(screen)]
use why2_chat::network::screen::client::options as screen_options;

use crate::tr;
use crate::i18n;
use crate::types::*;
use crate::state::AppState;
use crate::servers::{ self, StoredServer };
use crate::emit::say;

#[cfg(voice)]
use crate::emit::emit_voice;

use crate::net::send_packet;

#[cfg(voice)]
pub(crate) const AUDIO_SETTINGS: &[SettingsKey] =
&[
    ("settings.section.audio", "settings.row.input_device",      "input_device",      ClientKind::Device { input: true }),
    ("settings.section.audio", "settings.row.output_device",     "output_device",     ClientKind::Device { input: false }),
    ("settings.section.audio", "settings.row.input_volume",      "input_volume",      ClientKind::Volume),
    ("settings.section.audio", "settings.row.output_volume",     "output_volume",     ClientKind::Volume),

    ("settings.section.audio", "settings.row.sound_effect_volume", "sound_effect_volume", ClientKind::Volume),
    ("settings.section.audio", "settings.row.media_volume", "media_volume", ClientKind::Volume),
    ("settings.section.audio", "settings.row.media_normalisation", "media_normalisation", ClientKind::Toggle { invert: false }),

    //THE ATTACHED SHARE'S OWN PLAYBACK, WHICH ONLY A BUILD THAT CAN WATCH ONE HAS
    #[cfg(screen)]
    ("settings.section.audio", "settings.row.screen_volume",     "screen_volume",     ClientKind::Volume),
    ("settings.section.audio", "settings.row.noise_suppression", "noise_suppression", ClientKind::Toggle { invert: false }),
    ("settings.section.audio", "settings.row.automatic_gain",    "automatic_gain",    ClientKind::Toggle { invert: false }),
];

#[cfg(not(voice))]
pub(crate) const AUDIO_SETTINGS: &[SettingsKey] = &[];

pub(crate) const INTERFACE_SETTINGS: &[SettingsKey] =
&[
    //THE CRATE'S OWN KEY, SO BOTH CLIENTS SPEAK ONE LANGUAGE
    ("settings.section.interface", "settings.row.language", "language", ClientKind::Language),

    ("settings.section.interface", "settings.row.disable_colors", "disable_colors", ClientKind::Toggle { invert: true }),

    //OFF, A POSTED PICTURE GOES UP AS A CAPTION WITH A BUTTON ON IT - THE WAY A REPLAYED ONE DOES -
    //RATHER THAN BEING DECODED AND DRAWN AS IT ARRIVES
    ("settings.section.interface", "settings.row.auto_show_images", "auto_show_images", ClientKind::Toggle { invert: false }),

    //ON, A VOICE MESSAGE IS FETCHED NEAR THE VIEW FOR ITS WAVEFORM
    ("settings.section.interface", "prefs.row.auto_load_voice", "auto_load_voice", ClientKind::Own),

    //OFF, A DOLLAR SIGN IS A DOLLAR SIGN: NOTHING BETWEEN A PAIR OF THEM IS TAKEN FOR A FORMULA, AND
    //THE LINE IS SHOWN AS IT WAS TYPED. THE CODE MARKUP HAS NO SUCH SWITCH - A FENCED BLOCK IS WHAT THE
    //SENDER MEANT EITHER WAY, WHILE MATH IS A MATTER OF TASTE
    ("settings.section.interface", "settings.row.render_math", "render_math", ClientKind::Toggle { invert: false }),

    ("settings.section.interface", "settings.row.show_id",          "show_id",          ClientKind::Toggle { invert: false }),
    ("settings.section.interface", "settings.row.show_message_ids", "show_message_ids", ClientKind::Own),
    ("settings.section.interface", "settings.row.show_timestamps",  "show_timestamps",  ClientKind::Toggle { invert: false }),
];

//ON, THE IDENTITY STEP TELLS THE SERVER WHICH CLIENT THIS IS - AND EVERY USER LIST THEN SAYS SO. IT IS
//OFF BY DEFAULT: WHAT SOMEBODY IS RUNNING IS THEIRS TO SHARE
pub(crate) const PRIVACY_SETTINGS: &[SettingsKey] =
&[
    ("settings.section.privacy", "settings.row.share_device",     "share_device",     ClientKind::Toggle { invert: false }),
    ("settings.section.privacy", "settings.row.typing_indicator", "typing_indicator", ClientKind::Toggle { invert: false }),
];

//THE ONE ROW IN THE BOX THAT IS NOT client.toml'S. THE WINDOW OPENS ON THE LIST AND DIALS NOTHING UNLESS
//THIS SAYS OTHERWISE, WHICH IS WHY None IS WHAT IT SHIPS WITH: A SESSION NOBODY ASKED FOR IS ONE TO BE
//LEFT AGAIN BY HAND
pub(crate) const STARTUP_SETTINGS: &[SettingsKey] =
&[
    ("prefs.section.startup", "prefs.row.auto_connect", "auto_connect", ClientKind::Choice),
];

//EVERY ROW THE BOX OFFERS, IN THE ORDER tui/settings.rs OPENS THEM
pub(crate) fn client_keys() -> impl Iterator<Item = &'static SettingsKey>
{
    AUDIO_SETTINGS.iter().chain(INTERFACE_SETTINGS).chain(PRIVACY_SETTINGS).chain(STARTUP_SETTINGS)
}

//CELLS OF VOLUME BAR AND THE STEP EITHER ARROW MOVES IT BY, BOTH AS tui/settings.rs HAS THEM. THE BAR IS
//DRAWN IN THE WINDOW, SO ONLY THE STEP IS OURS - THE CEILING IS THE VOICE CLIENT'S OWN
#[cfg(voice)]
pub(crate) const VOLUME_STEP: u32 = 5;

//ONE ROW OF THE TABLE ABOVE: THE HEADING'S AND THE LABEL'S LOCALE KEYS, THE KEY, AND WHAT THE KEY TAKES

#[tauri::command]
pub(crate) fn get_client_config() -> ClientConfig
{
    ClientConfig
    {
        show_id: config::read_config("show_id"),
        show_message_ids: servers::read_own("show_message_ids"),
        auto_load_voice: servers::read_own("auto_load_voice"),
        auto_show_images: config::read_config("auto_show_images"),
        show_timestamps: config::read_config("show_timestamps"),
        disable_colors: config::read_config("disable_colors"),
        render_math: config::read_config("render_math"),
        media_volume: config::read_config("media_volume"),
        #[cfg(voice)]
        output_volume: voice_options::get_output_volume(),
        #[cfg(not(voice))]
        output_volume: config::read_config("output_volume"),
        media_normalisation: config::read_config("media_normalisation"),
    }
}


pub(crate) fn client_kind(key: &str) -> Option<ClientKind>
{
    client_keys().find(|(_, _, candidate, _)| *candidate == key).map(|(_, _, _, kind)| *kind)
}

//OUR OWN CONFIG, AS THE SETTINGS BOX SHOWS IT. THE TUI READS EVERY VALUE OUT OF THE CONFIG ONCE WHEN THE
//OVERLAY OPENS AND NEVER RE-READS IT WHILE DRAWING - SO DOES THIS
pub(crate) fn client_settings() -> Vec<ClientSetting>
{
    client_keys().map(|(section, label, key, kind)| ClientSetting
    {
        label: i18n::text(label),
        key: key.to_string(),
        section: i18n::text(section),
        value: match kind
        {
            ClientKind::Toggle { invert } =>
            {
                let stored = config::read_config::<bool>(key);

                ClientValue::Toggle(if *invert { !stored } else { stored })
            },

            ClientKind::Own => ClientValue::Toggle(servers::read_own(key)),

            //THE ONLY ROW WHOSE ANSWER IS NOT IN THE CONFIG AT ALL: THE SERVER LIST IS OURS, AND SO IS
            //THE KEY POINTING INTO IT (SEE servers.rs)
            ClientKind::Choice => ClientValue::Choice
            {
                id: servers::auto_connect().unwrap_or_default(),
                options: servers::load().into_iter().map(|server| ChoiceOption
                {
                    label: server_label(&server),
                    id: server.id,
                }).collect(),
                none: true,
            },

            ClientKind::Language => ClientValue::Choice
            {
                id: crate::i18n::language(),
                options: crate::i18n::languages(),
                none: false,
            },

            #[cfg(voice)]
            ClientKind::Volume if *key == "media_volume" => ClientValue::Volume
            {
                percent: voice_options::get_media_volume(),
                max: voice_options::get_output_volume(),
                step: 1,
            },

            #[cfg(voice)]
            ClientKind::Volume => ClientValue::Volume
            {
                percent: voice_options::clamp_volume(config::read_config::<u32>(key)),
                max: voice_consts::VOLUME_MAX,
                step: VOLUME_STEP,
            },

            #[cfg(voice)]
            ClientKind::Device { input } => ClientValue::Device
            {
                id: config::read_config::<String>(key),
                input: *input,
            },
        },
    }).collect()
}

//A ROW OF THE SERVER LIST AS THE PICKER SAYS IT: WHAT THE SERVER CALLS ITSELF WHERE WE HAVE HEARD IT SAY
//SO, THE ADDRESS OTHERWISE - AND WHO WE ARE THERE, SINCE THE SAME ADDRESS TWICE IS TWO ACCOUNTS
fn server_label(server: &StoredServer) -> String
{
    let name = server.name.as_deref().filter(|name| !name.is_empty()).unwrap_or(&server.address);

    if server.username.is_empty() { name.to_string() } else { format!("{name} ({})", server.username) }
}

#[tauri::command]
pub(crate) fn get_client_settings() -> Vec<ClientSetting>
{
    client_settings()
}

//EVERY DEVICE THE VOICE CLIENT COULD OPEN. THE LIST COMES FROM THE VOICE CLIENT ITSELF, SO IT IS
//ENUMERATED IN THE SAME cpal HOST THAT LATER OPENS THE CHOSEN ONE (BLOCKING, HENCE spawn_blocking)
#[tauri::command]
pub(crate) async fn get_audio_devices() -> AudioDevices
{
    #[cfg(not(voice))]
    return AudioDevices::default();

    #[cfg(voice)]
    task::spawn_blocking(||
    {
        let entry = |device: voice::AudioDevice| AudioDeviceInfo { id: device.id, label: device.label };
        let (input, output) = voice::list_devices();

        AudioDevices
        {
            input: input.into_iter().map(entry).collect(),
            output: output.into_iter().map(entry).collect(),
        }
    }).await.unwrap_or_default()
}

//FLIP ONE TOGGLE. IT IS WRITTEN THROUGH IMMEDIATELY - client.toml IS OURS, AND THE INTERFACE KEYS ARE THE
//ONES THE PANE DRAWS ITSELF FROM, SO THE CONFIG COMES BACK FOR THE WINDOW TO REDRAW ON THE SPOT
#[tauri::command]
pub(crate) fn set_client_setting(key: String, on: bool) -> Result<ClientConfig, String>
{
    let invert = match client_kind(&key)
    {
        Some(ClientKind::Toggle { invert }) => invert,

        //OURS, NOT client.toml'S
        Some(ClientKind::Own) =>
        {
            servers::write_own(&key, on)?;
            return Ok(get_client_config());
        },

        _ => return Err(tr!("bridge.unknown_setting")),
    };

    config::client_write_bool(&key, if invert { !on } else { on });

    //THE TWO AUDIO TOGGLES ARE READ BY THE CAPTURE CALLBACK OUT OF ITS OWN GLOBALS, NOT OFF THE DISK
    #[cfg(voice)]
    match key.as_str()
    {
        "noise_suppression" => voice_options::set_noise_suppression(on),
        "automatic_gain" => voice_options::set_automatic_gain(on),
        "media_normalisation" => voice_options::set_media_normalisation(on),
        _ => {},
    }

    Ok(get_client_config())
}

//POINT A CHOICE ROW SOMEWHERE ELSE. THE SERVER LIST'S GOES WHERE THE LIST LIVES - AN EMPTY ID IS None,
//WHICH IS OPENING ON THE LIST - AND THE LANGUAGE INTO client.toml, WHERE THE TUI READS IT TOO
#[tauri::command]
pub(crate) fn set_client_choice(key: String, id: String, app: AppHandle) -> Result<(), String>
{
    match client_kind(&key)
    {
        Some(ClientKind::Choice) => servers::set_auto_connect(id),
        Some(ClientKind::Language) => i18n::set_language(&app, &id),

        _ => Err(tr!("bridge.unknown_setting")),
    }
}

//SLIDE ONE VOLUME. THE STORED VALUE COMES BACK BECAUSE THE CEILING IS THE VOICE CLIENT'S, NOT THE BOX'S -
//A ROW THAT DREW WHAT IT ASKED FOR RATHER THAN WHAT WAS KEPT WOULD SIT ABOVE THE MAXIMUM LOOKING APPLIED
#[tauri::command]
pub(crate) fn set_client_volume(key: String, percent: u32, app: AppHandle) -> Result<u32, String>
{
    //THERE IS NO VOLUME TO SLIDE IN A BUILD WITH NO STREAMS TO SLIDE IT ON, AND NO ROW THAT ASKS
    #[cfg(not(voice))]
    { let _ = (key, percent, app); return Err(tr!("bridge.no_voice")) }

    #[cfg(voice)]
    {
    let Some(ClientKind::Volume) = client_kind(&key) else { return Err(tr!("bridge.unknown_setting")) };

    let percent = voice_options::clamp_volume(percent);
    let percent = if key == "media_volume" { percent.min(voice_options::get_output_volume()) } else { percent };

    config::client_write_int(&key, percent as i64);

    //LIVE-UPDATE THE RUNNING STREAMS - A VOLUME IS THE ONE SETTING THAT IS USELESS A SESSION LATER
    match key.as_str()
    {
        "input_volume" => voice_options::set_input_volume(percent),
        "output_volume" => voice_options::set_output_volume(percent),
        "media_volume" => voice_options::set_media_volume(percent),
        "sound_effect_volume" => voice_options::set_sound_effect_volume(percent),

        #[cfg(screen)]
        "screen_volume" => screen_options::set_screen_volume(percent),
        _ => {},
    }

    //THE MICROPHONE READING IN THE STATUS ROW COUNTS 0% AS OFF, SO IT MOVES WITH THIS
    emit_voice(&app);

    Ok(percent)
    }
}

//POINT ONE OF THE TWO DEVICE KEYS SOMEWHERE ELSE. AN EMPTY ID IS "WHATEVER THE SYSTEM PICKS", WHICH IS
//WHAT THE CONFIG SHIPS WITH - AND A RUNNING CALL REBUILDS ITS STREAMS WITHOUT BEING DROPPED
#[tauri::command]
pub(crate) fn set_client_device(key: String, id: String) -> Result<(), String>
{
    #[cfg(not(voice))]
    { let _ = (key, id); return Err(tr!("bridge.no_voice")) }

    #[cfg(voice)]
    {
        let Some(ClientKind::Device { .. }) = client_kind(&key) else { return Err(tr!("bridge.unknown_setting")) };

        config::client_write(&key, &id);
        voice_options::mark_devices_changed();

        Ok(())
    }
}

//WHICH OF THE PHONE'S TWO SPEAKERS THE CALL COMES OUT OF. IT IS NOT A SETTING AND IT IS NOT A COMMAND -
//THERE IS NOTHING IN THE PROTOCOL ABOUT IT, AND NOTHING TO KEEP EITHER, SINCE A ROUTE IS ABOUT THE CALL
//THAT IS RUNNING - BUT IT ENDS UP IN THE SAME PLACE A DEVICE ROW DOES, BECAUSE POINTING THE PLAYBACK
//STREAM SOMEWHERE ELSE IS THE ONLY WAY ANDROID WILL ACTUALLY MOVE IT (SEE android.rs::apply_route).
//THE PANEL REDRAWS FROM THE ANSWER, THE WAY IT DOES FOR EVERY OTHER HALF OF THE CALL
#[tauri::command]
pub(crate) fn set_voice_speaker(on: bool, app: AppHandle) -> Result<(), String>
{
    #[cfg(not(target_os = "android"))]
    { let _ = (on, app); return Err(tr!("bridge.no_route")) }

    #[cfg(target_os = "android")]
    {
        crate::android::set_speaker(on);

        emit_voice(&app);

        Ok(())
    }
}

//THE EDITED SERVER ROWS, IN ONE GO. THE BOX HOLDS THEM UNTIL THIS IS CALLED BECAUSE server.toml IS NOT
//OURS TO WRITE - THE ANSWER IS THE CONFIG AS IT ACTUALLY STANDS, WHICH IS WHAT REDRAWS THE ROWS
#[tauri::command]
pub(crate) async fn save_server_settings(settings: Vec<SettingRow>, app: AppHandle, state: State<'_, AppState>) -> Result<(), String>
{
    if settings.is_empty() { return Ok(()) }

    let Some(write_stream) = state.write_stream.lock().await.clone() else { return Err(tr!("bridge.not_connected")) };

    //A KEY THE SERVER ONLY READS AT STARTUP IS STORED LIKE ANY OTHER - IT JUST WILL NOT DO ANYTHING YET
    let restart = settings.iter().filter(|row| row.restart).map(|row| row.key.clone()).collect::<Vec<String>>();

    let settings = settings.into_iter().map(|row| ServerSetting
    {
        key: row.key,
        value: match row.value
        {
            SettingValueInfo::Toggle(on) => SettingValue::Toggle(on),
            SettingValueInfo::Number(number) => SettingValue::Number(number),
            SettingValueInfo::Text(text) => SettingValue::Text(text),
        },

        //THE SERVER IS THE ONE WHO KNOWS THESE - SENDING THEM BACK WOULD ONLY BE US QUOTING IT
        section: String::new(),
        description: String::new(),
        restart: false,
    }).collect();

    send_packet(&state, &write_stream, PacketCode::ServerSettingsSave { settings }).await;

    //STORED IS NOT THE SAME AS IN USE FOR THESE - SAY SO ONCE, WHERE THE USER READS THINGS
    if !restart.is_empty()
    {
        say(&app, ChatMessage::notice(tr!("settings.restart_note", keys = restart.join(", "))));
    }

    Ok(())
}

//THE ONE BUTTON THAT ENDS THE SESSION FOR EVERYBODY ON THE SERVER. IT IS THE LAST THING THIS SOCKET
//CARRIES: THE SERVER ANSWERS BY DISCONNECTING EVERYBODY AND GOING DOWN, WHICH LANDS US BACK IN THE
//CONNECT BOX LIKE ANY OTHER DROP
#[tauri::command]
pub(crate) async fn restart_server(app: AppHandle, state: State<'_, AppState>) -> Result<(), String>
{
    let Some(write_stream) = state.write_stream.lock().await.clone() else { return Err(tr!("bridge.not_connected")) };

    send_packet(&state, &write_stream, PacketCode::ServerRestart).await;

    say(&app, ChatMessage::notice(tr!("settings.restarting")));

    Ok(())
}

//THE ANSWERS ONE PARAMETER ACCEPTS. THE COLOR NAMES ARE crossterm'S OWN AND ARE NOWHERE ON THE SCREEN, AND
//A MONITOR IS NAMED BY THE DISPLAY SERVER (DP-3, \\.\DISPLAY2) - NEITHER IS SOMETHING TO GUESS AT. THIS IS
//ASKED FOR EVERY TIME THE CARET LANDS ON SUCH A PARAMETER RATHER THAN ONCE: A MONITOR PLUGGED IN MID-SESSION
//IS STILL SUPPOSED TO SHOW UP HERE

// The terminal client uses the same role names and comma-separated overrides.
const CUSTOM_COLORS: &[&str] = &[
    "background", "text", "muted", "accent", "highlight", "error", "heart", "ok", "logo", "code_bg",
    "selected", "mention", "selection", "arg_required", "arg_optional", "arg_active",
];

fn theme_color(value: &str) -> Option<String>
{
    let hex = value.strip_prefix('#').unwrap_or(value);
    (hex.len() == 6 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| format!("#{}", hex.to_ascii_uppercase()))
}

#[tauri::command]
pub(crate) fn get_custom_theme() -> std::collections::BTreeMap<String, String>
{
    config::read_config::<String>("custom_theme").split(',')
        .filter_map(|entry| entry.split_once('='))
        .filter(|(role, _)| CUSTOM_COLORS.contains(role))
        .filter_map(|(role, color)| Some((role.to_owned(), theme_color(color)?)))
        .collect()
}

#[tauri::command]
pub(crate) fn set_custom_color(role: String, color: String) -> Result<(), String>
{
    if !CUSTOM_COLORS.contains(&role.as_str()) { return Err(tr!("bridge.unknown_setting")); }

    static EDIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _edit = EDIT.lock().unwrap();
    let mut overrides = get_custom_theme();

    if color.trim().is_empty() { overrides.remove(&role); }
    else
    {
        let color = theme_color(color.trim()).ok_or_else(|| tr!("settings.custom_theme.invalid"))?;
        overrides.insert(role, color);
    }

    let value = overrides.into_iter().map(|(role, color)| format!("{role}={color}")).collect::<Vec<_>>().join(",");
    config::client_write("custom_theme", &value);
    Ok(())
}
