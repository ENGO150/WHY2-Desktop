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


import type { Locale } from "./i18n";

//THE LOBBY HAS NO NAME - EVERY CHANNEL-KEYED MAP USES THE EMPTY STRING FOR IT
export const LOBBY = "";
export type UIState = "server_select" | "username_prompt" | "password_prompt" | "connected";

//ONE SERVER THE WINDOW REMEMBERS, THE MIRROR OF servers.rs' StoredServer. THE PASSWORD IS OPTIONAL AND
//AN ABSENT ONE MEANS "ASK ME" - THE FILE IT LIVES IN IS THE USER'S OWN AND NOBODY ELSE'S (0600)
export interface StoredServer
{
    id: string;
    address: string;
    username: string;
    password: string | null;
    name: string | null;
    icon: string | null; //ITS PICTURE'S HASH, KEPT FOR THE LIST
}

//THE SERVER'S ICON AT ONE SIZE
export interface IconSource
{
    size: number;
    source: string; //A data: URL
}

//WHAT AN /account FORM DOES
export type AccountAction = "passwd" | "rename" | "delete";

export type MessageKind = "user" | "private" | "plain" | "system" | "notice" | "ok" | "error" | "title";

export interface ChatMessage
{
    kind: MessageKind;
    prefix: string | null;
    username: string;
    text: string;
    id: number | null;
    message_id: number | null; //THE SERVER'S ID, WHAT /delete TAKES
    timestamp: number | null;  //WHEN THE SERVER SAW IT, UNIX SECONDS
    username_color: number | null;
    message_color: number | null;
    webhook: boolean;
    direct: DirectPeer | null; //SET ON A PRIVATE MESSAGE, AND ON NOTHING ELSE
    image: MessageImage | null; //SET ON A LINE THAT IS A PICTURE, AND ON NOTHING ELSE
    voice: MessageVoice | null; //A VOICE MESSAGE
    reply: number | null;       //THE MESSAGE IT ANSWERS
    hearts: string[];           //WHO HEARTED IT
    edited: boolean;            //REWORDED SINCE SENT
    pinned: boolean;            //PINNED BY A MODERATOR
}

//A PICTURE SOMEBODY SENT. IT IS A LINE THEY SAID LIKE ANY OTHER - THEIR NAME, THEIR FACE - WITH THE
//PICTURE WHERE THE TEXT WOULD BE. ONE THAT ARRIVED WITH ITS OWN BYTES CARRIES source; ONE THE HISTORY
//ONLY NAMED CARRIES hash, AND NOTHING IS FETCHED UNTIL SOMEBODY ASKS TO SEE IT
export interface MessageImage
{
    filename: string;
    hash: string | null;   //THE CONTENT HASH, WHICH IS WHAT THE SERVER IS ASKED FOR THE PICTURE WITH
    source: string | null; //THE PICTURE ITSELF, AS A data: URL
    state: PictureState;   //WHAT THE CAPTION OFFERS WHILE THERE IS NO PICTURE UNDER IT
    width: number;
    height: number;
}

//A VOICE MESSAGE'S CLIP
export interface MessageVoice
{
    hash: string;
    duration: number; //MS
}

//A CLIP'S BARS, OR GONE FROM THE SERVER
export type Waveform = number[] | "gone";

//WHAT THIS PLATFORM CAN DO WITH A PICTURE SOMEBODY IS KEEPING (picture_actions): WHETHER THERE IS A
//CLIPBOARD THAT TAKES PIXELS, AND WHETHER THERE IS A FILE DIALOG TO ASK "WHERE" WITH. A PHONE HAS
//NEITHER, SO ITS MENU IS THE ONE ITEM AND THE PICTURE GOES WHERE A PHONE KEEPS PICTURES
export interface PictureActions
{
    copy: boolean;
    ask: boolean;
}

//WHAT THE BRIDGE SAYS ABOUT A CAPTION'S PICTURE. deferred CARRIES NO BUTTON AND IS ASKED FOR WHEN IT IS
//LOOKED AT
export type PictureState = "absent" | "deferred" | "waiting";

//WHAT THERE IS TO DRAW UNDER A CAPTION - AND, WHILE THERE IS NOTHING, WHAT THE CAPTION OFFERS INSTEAD.
//THE TUI'S Picture, MINUS THE READY ARM: A PICTURE THAT IS HERE IS THE MESSAGE'S OWN source
export type PictureStatus = PictureState | "gone";

//WHO A PRIVATE MESSAGE IS WITH - THE OTHER PERSON WHICHEVER WAY IT WENT. THE ECHO OF ONE WE SENT NAMES
//THE RECIPIENT AND CARRIES NO AUTHOR, SO outgoing IS WHICH SIDE OF THE CONVERSATION THE LINE IS ON
export interface DirectPeer
{
    persistent: boolean;
    username: string;
    outgoing: boolean;
}

//ONE CONVERSATION. A PM IS NOT A LINE OF WHATEVER CHANNEL WAS OPEN WHEN IT LANDED, SO IT KEEPS ITS OWN
//SCROLLBACK THE WAY A CHANNEL DOES - AND ITS OWN COUNT OF WHAT ARRIVED WHILE IT WAS NOT BEING LOOKED AT
export interface DirectChat
{
    username: string;
    unread: number;
}

export interface BlockRow
{
    depth: number;
    id: number | null;
    text: string;
    note: string | null;
    color: number | null;  //THE NAME'S OWN COLOR, WHERE THE ROW IS A PERSON
    device: string | null; //AND WHAT THEY ARE ON, WHERE THEY SHARE IT
    accent: boolean;
}

//WHAT IS UP FOR DOWNLOAD. THE PROTOCOL CARRIES A NAME AND AN ID AND NOTHING ELSE - NO SIZE, NO TIME - SO
//THE ROW IS THE NAME, WHAT KIND OF FILE THE NAME SAYS IT IS, AND THE TWO IDS /download TAKES
export interface FileInfo
{
    id: number;
    name: string;
}

//OUR OWN SHARE. THE MONITOR IS PICKED ON THIS MACHINE AND NEVER LEAVES IT, SO IT IS WORTH SAYING BACK
//TO THE ONE PERSON WHO CAN SEE IT - AND IT ONLY MEANS ANYTHING WHILE THERE IS A SHARE
export interface ScreenState
{
    sharing: boolean;
    monitor: string | null;
    sound: boolean;
}

//ONE USER WHOSE SCREEN IS UP FOR WATCHING
export interface ScreenUser
{
    id: number;
    username: string;
}

export interface FileOwner
{
    id: number;
    username: string;
    files: FileInfo[];
}

//ONE THING IN THE PANE. A LIST (/files, /list, THE BAN LIST) IS AN ENTRY IN THE SCROLLBACK RATHER THAN A
//WINDOW THAT COVERS IT - IT IS AN ANSWER TO SOMETHING THAT WAS ASKED, AND IT BELONGS WHERE IT WAS ASKED
export type PaneEntry =
    | { entry: "message"; message: ChatMessage; picture?: PictureStatus; replayed?: boolean }
    | { entry: "block"; title: string; rows: BlockRow[] }
    | { entry: "transfer"; uid: string };

//ONE USER'S PROFILE, AS profile.rs HANDS IT OVER
export interface ProfileInfo
{
    username: string;
    bio: string;
    pronouns: string;
    website: string;
    status: string;
    online_status: boolean;
    avatar: string | null; //HASH AS HEX
    role: string;
}

//ONE FILE ON ITS WAY, AND HOW FAR IT GOT
export interface TransferInfo
{
    uid: string;
    filename: string;
    total: number;
    upload: boolean;
    image: boolean;
    avatar: boolean;
    icon: boolean; //THE SERVER'S PICTURE
    done: number;
    outcome: boolean | null; //null WHILE IT RUNS
}

export interface OnlineUser
{
    username: string;
    username_color: number | null;
    id: number;
    channel: string | null;
    device: string | null; //WHAT THEY ARE ON, WHERE THEY SHARE IT - "tui", "desktop" OR "phone"
    role: string;
    rank: number; //THE ROLE'S PLACE, LOWEST FIRST
}

//A REGISTERED USER NOBODY IS CONNECTED AS. A SERVER THAT KEEPS ITS REGISTERED USERS TO ITSELF SENDS NONE
//AT ALL, WHICH IS NOT AN EMPTY LIST BUT NO LIST - AND NO PANEL EITHER
export interface OfflineUser
{
    id: number;
    username: string;
    username_color: number | null;
    role: string;
    rank: number;
}

//THE NAME OF THE SET A PARAMETER ACCEPTS - "free" IS EVERYTHING ELSE, AND HAS NOTHING TO OFFER
export type ArgValues = "free" | "colors" | "paths" | "images" | "monitors" | "roles" | "bools" | "webhook_actions";

export interface CommandArgInfo
{
    name: string;
    description: string;
    required: boolean;
    values: ArgValues;
}

export interface SubcommandInfo
{
    name: string;
    triggers: string[];
    description: string;
    args: CommandArgInfo[];
}

export interface CommandInfo
{
    name: string;
    triggers: string[];
    description: string;
    args: CommandArgInfo[];
    subcommands: SubcommandInfo[];
}

//WHAT ONE OF OUR OWN KEYS HOLDS. A VOLUME CARRIES THE RANGE IT LIVES IN ALONG WITH IT, SO THE SLIDER IS
//DRAWN AGAINST THE VOICE CLIENT'S OWN CEILING RATHER THAN A NUMBER COPIED OVER HERE
export type ClientValueInfo =
    | { kind: "toggle"; value: boolean }
    | { kind: "volume"; value: { percent: number; max: number; step: number } }
    | { kind: "device"; value: { id: string; input: boolean } } //EMPTY ID = WHATEVER THE SYSTEM PICKS
    | { kind: "choice"; value: { id: string; options: ChoiceOption[]; none: boolean } }; //EMPTY ID = NONE, WHERE none SAYS THERE IS ONE

//ONE ANSWER A CHOICE ROW OFFERS - THE SERVER TO OPEN ON, AND NOTHING ELSE YET. IT IS THE SHAPE A DEVICE
//HAS, AND DELIBERATELY SO: THE PICKER IS ONE LIST OF id/label PAIRS AND DOES NOT CARE WHO OPENED IT
export interface ChoiceOption
{
    id: string;
    label: string;
}

//ONE ROW OF client.toml THE SETTINGS DIALOG OFFERS. EVERY ONE OF THEM IS WRITTEN THROUGH THE MOMENT IT IS
//TOUCHED - THIS CONFIG IS OURS, UNLIKE THE SERVER'S
export interface ClientSetting
{
    label: string;
    key: string;
    section: string;
    value: ClientValueInfo;
}

//THE THREE DATATYPES server.toml UNDERSTANDS
export type SettingValueInfo =
    | { kind: "toggle"; value: boolean }
    | { kind: "number"; value: number }
    | { kind: "text"; value: string };

//AND EVERYTHING A ROW OF THE DIALOG CAN HOLD, WHICHEVER CONFIG IT CAME FROM
export type SettingsValue = SettingValueInfo | ClientValueInfo;

//ONE DEVICE AS THE PICKER SHOWS IT. THE id IS WHAT client.toml HOLDS AND WHAT THE VOICE CLIENT OPENS -
//THE label IS DISPLAY ONLY, AND IS NOT UNIQUE (ALSA HANDS OUT THE SAME DESCRIPTION TO SEVERAL PCMs)
export interface AudioDevice
{
    id: string;
    label: string;
}

export interface AudioDevices
{
    input: AudioDevice[];
    output: AudioDevice[];
}

//THE DEVICE LIST, OPENED ON TOP OF THE SETTINGS ROWS BY THE ROW THAT WANTS IT
export interface Picker
{
    title: string;
    entries: ChoiceOption[]; //ENTRY 0 IS ALWAYS THE ABSENT ANSWER - THE SYSTEM DEFAULT, OR None
    selected: number;
    row: number;            //THE SETTINGS ROW THAT OPENED IT
}

//ONE USER OF THE CALL, AS THE VOICE LIST DRAWS THEM
export interface VoiceUser
{
    id: number;
    username: string;
    speaking: boolean;

    //THEIR PING, AND null WHILE WE ARE NOT RECEIVING THEM - A ROW THE SERVER'S ROSTER PUT THERE IS IN
    //VOICE ALL THE SAME, WE SIMPLY HAVE NO PING FOR THEM, AND 0ms WOULD BE A LIE RATHER THAN A BLANK
    latency: number | null;
    local: boolean; //US - THE ONE ROW WITH NO LATENCY TO SHOW
    muted: boolean;
    mic_muted: boolean;
}

//THE WHOLE OF WHAT THE WINDOW KNOWS ABOUT THE CALL. THE THREE MOVE INDEPENDENTLY, AND A PANEL DRAWN
//FROM HALF OF THEM WOULD LIE ABOUT THE REST, SO THEY ARRIVE TOGETHER
export interface VoiceState
{
    enabled: boolean;
    mic: boolean;
    users: VoiceUser[];

    //WHICH OF A PHONE'S TWO SPEAKERS THE CALL IS ON, AND null WHERE THERE IS NO SUCH QUESTION TO ASK -
    //A MACHINE WITH ONE PAIR OF SPEAKERS DRAWS NO BUTTON FOR IT
    speaker: boolean | null;
}

//ONE ROW OF server.toml, BOTH WAYS - WHAT THE SERVER SENT, AND WHAT A SAVE SENDS BACK
export interface SettingRow
{
    key: string;
    value: SettingValueInfo;
    section: string;
    description: string;
    restart: boolean;
}

//ONE ROW OF THE SETTINGS DIALOG, WHICHEVER CONFIG IT IS SHOWING
export interface SettingsItem
{
    label: string;
    key: string;
    value: SettingsValue;
    hint: string;      //THE COMMENT THE SERVER SENT ALONG (EMPTY ON A CLIENT ROW)
    changed: boolean;  //EDITED AND NOT SAVED YET - ONLY A SERVER ROW IS EVER LEFT UNSAVED
    restart: boolean;  //SAVING IT STORES IT, BUT THE RUNNING SERVER KEEPS USING WHAT IT READ AT STARTUP
}

export type SettingsRow =
    | { row: "header"; label: string }
    | { row: "item"; item: SettingsItem }
    | { row: "action"; action: "save" | "restart" }; //A BUTTON - THE SERVER ROWS ARE THE ONLY THING THAT NEEDS ONE

//THE DIALOG ITSELF, IN EITHER OF ITS TWO MODES
export interface SettingsBox
{
    rows: SettingsRow[];
    selected: number;
    server: boolean;          //THE ROWS BELONG TO server.toml, WHICH IS NOT OURS TO WRITE
    edit: string | null;      //WHAT IS BEING TYPED INTO THE SELECTED ROW
    saving: boolean;          //A SAVE IS ON THE WIRE, WAITING FOR THE SERVER TO ANSWER WITH WHAT IT STORED
    confirm: boolean;         //THE RESTART BUTTON IS ARMED BY ONE PRESS AND FIRED BY THE NEXT

    //WHAT cpal REPORTED, ENUMERATED ONCE WHEN THE DIALOG OPENS - THE SERVER'S ROWS HAVE NO USE FOR EITHER
    devices: AudioDevices;
    picker: Picker | null;
}

//ONE ANSWER A PARAMETER ACCEPTS, AS THE BRIDGE HANDS IT OVER
export interface VocabularyValue
{
    value: string;
    color: number | null;
}

export interface ClientConfig
{
    show_id: boolean;
    show_message_ids: boolean;
    auto_load_voice: boolean;
    auto_show_images: boolean;
    show_timestamps: boolean;
    disable_colors: boolean;
    render_math: boolean;
    media_volume: number;
    output_volume: number;
    media_normalisation: boolean;
}

export interface TofuPrompt
{
    host: string;
    hash: string;
    pinned: string | null;
    mismatch: boolean;
}

//ONE ROW OF THE COMMAND PALETTE: A COMMAND, OR ONE ACTION OF A COMMAND THAT TAKES ONE (/server mute).
//AN ACTION SPEAKS FOR ITSELF FROM HERE ON - ITS OWN PARAMETERS, ITS OWN DESCRIPTION
export interface PaletteEntry
{
    name: string;              //WHAT THE USER TYPES TO GET HERE, WITHOUT THE PARAMETERS (server mute)
    word: string[];            //EVERY SPELLING OF THE LAST WORD OF IT - THE ONE BEING TYPED
    parent: string[] | null;   //EVERY SPELLING OF THE COMMAND WORD IN FRONT OF IT, WHERE THERE IS ONE
    description: string;
    args: CommandArgInfo[];
}

//WHAT THE PALETTE IS SHOWING. THE TUI'S PaletteMode, MINUS NOTHING: A MENU OF COMMANDS OR ACTIONS, THE
//ANSWERS ONE PARAMETER ACCEPTS WHERE THERE IS A KNOWN LIST OF THEM, OR THE PLAIN SIGNATURE HINT
export type PaletteState =
    | { mode: "hidden" }
    | { mode: "menu"; entries: PaletteEntry[] }
    | { mode: "values"; arg: CommandArgInfo | null; matches: VocabularyValue[]; start: number } //null arg = A MENTION
    | { mode: "signature"; entry: PaletteEntry; active: number | null };

//THE SHAPE OF THE PALETTE BEFORE ITS VOCABULARY IS IN HAND - EVERYTHING BUT THE VALUES MODE IS ALREADY
//FINAL, AND THAT ONE STILL HAS TO BE ASKED FOR
export type PaletteShape =
    | PaletteState
    | { mode: "pending"; entry: PaletteEntry; active: number; arg: CommandArgInfo; typed: string; start: number };

export type BridgeEvent =
    | { event: "connected"; data: { server: string } }
    | { event: "request_username"; data: { registration: boolean; min: number; max: number } }
    | { event: "request_password"; data: { register: boolean } }
    | { event: "username_rejected"; data?: null }
    | { event: "password_rejected"; data: { min: number } }
    | { event: "authenticated"; data: { role: string } }
    | { event: "role"; data: { role: string; rank: number; username: string } }
    | { event: "message"; data: { message: ChatMessage; channel: string | null } } //null = THE CURRENT PANE
    | { event: "deleted"; data: { message_id: number } }
    | { event: "hearts"; data: { message_id: number; hearts: string[] } }
    | { event: "list_hearts"; data: { message_id: number } }
    | { event: "edited"; data: { message_id: number; text: string } }
    | { event: "pinned"; data: { message_id: number; pinned: boolean } }
    | { event: "pins"; data: { messages: ChatMessage[] } }
    | { event: "history"; data: { messages: ChatMessage[]; start: number; more: boolean; older: boolean } }
    | { event: "private_history"; data: { messages: ChatMessage[]; start: number; more: boolean; older: boolean } }
    | { event: "private_unread"; data: { next: number; senders: [string, number, number][] } }
    | { event: "open_direct"; data: { username: string } }
    | { event: "typing"; data: { username: string; ttl: number } }
    | { event: "profile"; data: { profile: ProfileInfo; own: boolean; open: boolean; saved: boolean } }
    | { event: "profiles_disabled"; data?: null }
    | { event: "transfer"; data: { transfer: Omit<TransferInfo, "done" | "outcome"> } }
    | { event: "transfer_progress"; data: { uid: string; done: number } }
    | { event: "transfer_done"; data: { uid: string; ok: boolean } }
    | { event: "image_data"; data: { hash: string; image: MessageImage | null } }
    | { event: "voice_waveform"; data: { hash: string; waveform: number[] | null } }
    | { event: "playback"; data: { hash: string | null; ms: number; loading: boolean } }
    | { event: "recording"; data: { ms: number | null } }
    | { event: "stop_media" }
    | { event: "play_voice"; data: { message_id: number } }
    | { event: "popup"; data: { text: string } }
    | { event: "server_icon"; data: { hash: string | null } }
    | { event: "server_icon_image"; data: { hash: string; sources: IconSource[] } }
    | { event: "locale"; data: { locale: Locale } }
    | { event: "own_colors"; data: { username_color: number | null; message_color: number | null } }
    | { event: "tofu_prompt"; data: TofuPrompt }
    | { event: "users"; data: { users: OnlineUser[]; offline: OfflineUser[] | null } }
    | { event: "user_joined"; data: { user: OnlineUser } }
    | { event: "user_banned"; data: { username: string } }
    | { event: "user_left"; data: { id: number; registered: boolean } }
    | { event: "block"; data: { title: string; rows: BlockRow[] } }
    | { event: "files"; data: { owners: FileOwner[] } }
    | { event: "open_settings"; data?: null }
    | { event: "open_account"; data: { action: AccountAction } }
    | { event: "passwd"; data: { ok: boolean } }
    | { event: "account_rename_result"; data: { username: string | null } }
    | { event: "user_renamed"; data: { previous: string; username: string } }
    | { event: "account_deleted"; data: { ok: boolean } }
    | { event: "client_settings"; data: { settings: ClientSetting[] } }
    | { event: "voice"; data: { voice: VoiceState } }
    | { event: "screen"; data: { screen: ScreenState } }
    | { event: "screens"; data: { users: ScreenUser[] } }
    | { event: "watching"; data: { username: string | null } }
    | { event: "screen_muted"; data: { muted: boolean } }
    | { event: "server_settings"; data: { settings: SettingRow[]; saved: boolean } }
    | { event: "channel_changed"; data: { channel: string | null } }
    | { event: "channel_created"; data: { name: string } }
    | { event: "channel_destroyed"; data: { name: string } }
    | { event: "disconnected"; data: { reason: string | null; said: boolean } };
