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

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { invoke, Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import "./index.css";

//THE ONE STYLESHEET IN HERE THAT IS NOT OURS. IT COMES WITH ITS OWN FONTS, WHICH THE BUNDLE CARRIES -
//NOTHING IS FETCHED AT RUNTIME - AND math-inline/math-display IN widgets.css IS ALL WE ADD TO IT
import "katex/dist/katex.min.css";

import { LOBBY } from "./types";
import type
{
    UIState,
    StoredServer,
    DirectPeer,
    DirectChat,
    ScreenState,
    ScreenUser,
    FileOwner,
    PaneEntry,
    MessageKind,
    ProfileInfo,
    TransferInfo,
    ChatMessage,
    MessageImage,
    PictureActions,
    OnlineUser,
    OfflineUser,
    ArgValues,
    AudioDevices,
    CommandInfo,
    ClientSetting,
    SettingsItem,
    SettingsBox,
    Picker,
    VoiceState,
    VocabularyValue,
    ClientConfig,
    TofuPrompt,
    IconSource,
    PaletteEntry,
    PaletteShape,
    PaletteState,
    BridgeEvent,
    Waveform,
} from "./types";

import { ANSI_TRUE } from "./theme";
import { Icon, IconButton } from "./icons";
import { isKeyFrame, h264Config } from "./video";
import { PALETTE_ROWS, analyze, entryTyped, formatArg, mentions } from "./palette";
import { hasMarkup } from "./markup";
import { clock, sentAt, formatMessageId } from "./format";
import { setPlayback, type Voices } from "./voice";
import type { History } from "./history";
import { historyUp, historyDown, pushHistory } from "./history";
import { useNarrow, useTouch, scrollerAt, canScroll, SWIPE, SWIPE_SLOPE, SWIPE_SLOP, DRAWER_MS } from "./narrow";
import { TofuDialog, challenge } from "./tofu";
import { ScreensBox, ScreenMenu } from "./screens";
import { FilesBox } from "./files";
import { PinsBox } from "./pins";
import { LoginScreen } from "./login";
import type { ServerForm } from "./servers";
import { ServerSwitcher, AddServerDialog, useHoldMenu } from "./servers";
import { AccountDialog, type AccountBox } from "./account";
import { SettingsDialog } from "./settings-dialog";
import { applyTheme, cachedTheme, cachedCustomTheme, DEFAULT_THEME, type ThemeRole } from "./themes";
import { Sidebar } from "./sidebar";
import { isMedia, MEDIA_EXTENSIONS } from "./attachment";
import { Avatar, Overlay, PanelHeader } from "./components";
import type { WindowChrome } from "./titlebar";
import { TitleBar } from "./titlebar";
import { MemberColumn } from "./members";
import type { Pictures, Lines, HeldPicture } from "./messages";
import { renderNotice, renderChat, renderBlock, renderTransfer, renderDay, messageColor, PictureMenu, MessageMenu, HeartsMenu, MarkupPreview, PRELOAD_SCREENS } from "./messages";
import type { People, ProfileFields } from "./profile";
import { ProfileCard, ProfileEditor } from "./profile";
import { markWaiting, markLoading, deliverPicture, pictureName } from "./pictures";
import { sortRoster, sortOffline } from "./roster";
import
{
    NO_DEVICES,
    deviceEntries,
    choiceEntries,
    clientRows,
    serverRows,
    stepRow,
    landRow,
    unsavedRows,
} from "./settings";
import { t, tn, around, setLocale } from "./i18n";

//A DROP NOBODY ASKED FOR DIALS ITSELF BACK, THE WAY THE TUI'S Reconnect DOES - THE SAME WAIT AND THE SAME
//NUMBER OF TRIES. WHAT IS REPLAYED IS THE ROW'S OWN IDENTITY, WHICH THE LIST ALREADY HOLDS
const RECONNECT_DELAY = 3000;
const RECONNECT_ATTEMPTS = 5;

//HOW FAR A CLICK GOES INTO A PICTURE, AND HOW FAR TWO FINGERS MAY. A CLICK IS ONE STEP AND NOT A RANGE -
//IT IS THE MAGNIFYING GLASS AND THEN THE OTHER ONE - WHILE A PINCH IS A RANGE BY NATURE, AND ITS FLOOR IS
//THE PICTURE AS IT WAS: THERE IS NOTHING BELOW "ALL OF IT", THE LIGHTBOX ALREADY FITTING IT TO THE GLASS
const ZOOM = 2.5;
const ZOOM_MAX = 6;

//HOW LONG THE LIGHTBOX TAKES TO COME AND GO, AND HOW BLURRED THE WINDOW BEHIND IT IS
const LIGHTBOX_MS = 160;
const LIGHTBOX_BLUR = 3;

//AND HOW A FINGER ASKS FOR THAT STEP, WHICH IS TWICE AND NOT ONCE: A TAP ON A PICTURE IS HOW SOMEBODY
//DISMISSES THE ROOM IT IS STANDING IN AS OFTEN AS IT IS HOW THEY ZOOM IT, SO THE ZOOM IS THE SECOND OF A
//PAIR - CLOSE ENOUGH IN TIME AND IN PLACE TO BE THE SAME GESTURE, WHICH IS WHAT EVERY PHONE GALLERY DOES
const TAP_AGAIN = 300;
const TAP_SLOP = 32;

//A SHORTER PRESS OF THE RECORD BUTTON IS A TAP (tui/consts.rs)
const KEY_TAP = 400;

//AND HOW FAR A FINGER TRAVELS BEFORE IT IS MOVING THE PICTURE RATHER THAN TAPPING IT: A TAP IS NEVER
//PERFECTLY STILL, AND A PAN THAT STARTED AT THE FIRST PIXEL WOULD EAT THE SECOND HALF OF EVERY ZOOM
const PAN_SLOP = 8;


//HOW OFTEN THE COMPOSER TELLS THE BRIDGE IT IS STILL BEING WRITTEN IN
const TYPING_TICK = 1000;

//SECONDS OF SILENCE THAT START A NEW RUN
const RUN_GAP = 600;

//HOW SOON A CLICK FOLLOWS THE PRESS THAT CLOSED A CARD
const CARD_TOGGLE = 500;

//AND WHERE THE ZOOM IS ANCHORED. A FACTOR IS A NUMBER AND WHAT IS ACTUALLY BEING LOOKED AT IS THE POINT
//IT GREW OUT OF, WHICH IS WHERE THE CLICK OR THE PINCH LANDED - IN PERCENT OF THE PICTURE, SO IT SURVIVES
//THE WINDOW BEING RESIZED UNDER IT
//THE PICTURE BEING LOOKED AT, AND THE LINE IT CAME ON
interface Viewed
{
    image: MessageImage;
    message: ChatMessage | null;
}

interface Zoom
{
    scale: number;
    x: number;
    y: number;
}

//ONE PINCH IN PROGRESS: WHAT THE FINGERS STARTED AT, WHAT THE PICTURE WAS AT WHEN THEY LANDED, AND WHERE
//IT HAS GOT TO - THE LAST OF THOSE IS THE ONE THING THAT IS NOT STATE WHILE THE FINGERS ARE STILL DOWN
interface Pinch
{
    span: number;
    scale: number;
    x: number;
    y: number;
    live: number;
}

//WHAT THE PICKER OFFERS WHEN IT IS ASKED FOR A PICTURE. IT IS THE FORMATS misc::is_image RECOGNISES, AS
//FILE EXTENSIONS - THE HEADER IS WHAT ACTUALLY DECIDES (HERE, AND AGAIN ON THE SERVER), SO THIS IS A
//CONVENIENCE AND NOT A CHECK: ANYTHING ELSE CAN STILL BE TYPED OUT AS /image <PATH> AND WILL BE REFUSED
const IMAGE_EXTENSIONS =
[
    "png", "jpg", "jpeg", "gif", "bmp", "ico", "webp",
    "qoi", "hdr", "ff", "dds", "pnm", "pbm", "pgm", "ppm", "pam",
];


//ONE MESSAGE OF A PANE, BY ITS SERVER ID
function findMessage(pane: PaneEntry[], message_id: number): ChatMessage | null
{
    for (const entry of pane) if (entry.entry === "message" && entry.message.message_id === message_id) return entry.message;

    return null;
}

//ONE MESSAGE CHANGED, IN WHICHEVER PANE HOLDS IT
function patchMessage(panes: Record<string, PaneEntry[]>, message_id: number, change: (message: ChatMessage) => ChatMessage)
{
    for (const channel of Object.keys(panes))
    {
        const pane = panes[channel];
        const at = pane.findIndex((entry) => entry.entry === "message" && entry.message.message_id === message_id);

        if (at < 0) continue;

        const entry = pane[at] as Extract<PaneEntry, { entry: "message" }>;
        const next = [...pane];
        next[at] = { ...entry, message: change(entry.message) };

        return { ...panes, [channel]: next };
    }

    return panes;
}

//A LINE THIS CLIENT WRITES ITSELF
function localLine(kind: MessageKind, text: string): ChatMessage
{
    return {
        kind, prefix: null, username: "", text, id: null, message_id: null, timestamp: null,
        username_color: null, message_color: null, webhook: false, direct: null, image: null, voice: null, reply: null, hearts: [], edited: false,
        pinned: false,
    };
}

const DIRECT_PANE_PREFIX = "\0";
const directPane = (username: string) => `${DIRECT_PANE_PREFIX}${username}`;
type UploadDestination = { kind: "channel" } | { kind: "private"; username: string };

const newHistory = (): History => ({ entries: [], pos: 0, stash: null, prefix: null });

interface PrivateUnread
{
    count: number;
    newest: number;
}

function App()
{
    const [uiState, setUiState] = useState<UIState>("server_select");
    const [inputValue, setInputValue] = useState("");
    const [chatInput, setChatInput] = useState("");
    const [connecting, setConnecting] = useState(false);
    const [errorMsg, setErrorMsg] = useState("");
    const [hint, setHint] = useState("");
    const [registering, setRegistering] = useState(false);
    const [retrying, setRetrying] = useState("");
    const [address, setAddress] = useState("");

    //THE SERVERS THIS WINDOW REMEMBERS, WHICHEVER OF THEM IS IN FRONT, AND THE FORM THAT ADDS ONE. THE
    //TERMINAL CLIENT IS RUN AT A SERVER AND ASKS FOR EVERYTHING EVERY TIME; A WINDOW IS LEFT OPEN, SO
    //THE ADDRESS AND THE IDENTITY ARE ASKED ONCE AND KEPT (servers.rs, IN A FILE ONLY THE USER CAN READ)
    const [servers, setServers] = useState<StoredServer[]>([]);
    const [dialing, setDialing] = useState<StoredServer | null>(null);
    const [adding, setAdding] = useState(false);
    const [form, setForm] = useState<ServerForm>({ address: "", username: "", password: "" });
    const [serverName, setServerName] = useState("");
    const [username, setUsername] = useState("");
    const [role, setRole] = useState("user");
    const [theme, setTheme] = useState(() => cachedTheme() ?? DEFAULT_THEME);
    const [customColors, setCustomColors] = useState(cachedCustomTheme);
    const customWrites = useRef(Promise.resolve());
    const [paneByChannel, setPaneByChannel] = useState<Record<string, PaneEntry[]>>({});
    const [popupMessage, setPopupMessage] = useState("");
    const [commands, setCommands] = useState<CommandInfo[]>([]);
    const [config, setConfig] = useState<ClientConfig>({ show_id: false, show_message_ids: false, auto_load_voice: true, auto_show_images: true, show_timestamps: true, disable_colors: false, render_math: true, media_volume: 100, output_volume: 100, media_normalisation: true });
    const [tofu, setTofu] = useState<TofuPrompt | null>(null);
    const [tofuTyped, setTofuTyped] = useState("");
    const [users, setUsers] = useState<OnlineUser[]>([]);

    //THE REGISTERED USERS NOBODY IS CONNECTED AS, WHERE THE SERVER SENDS THEM AT ALL. null IS NOT AN
    //EMPTY LIST: IT IS A SERVER THAT KEEPS THEM TO ITSELF, AND THE COLUMN THEN HAS NO SUCH SECTION
    const [uploadChoice, setUploadChoice] = useState<{ path: string; destination: UploadDestination } | null>(null);
    const uploadChoiceRef = useRef<HTMLDivElement>(null);
    const bannedUsers = useRef(new Set<string>());
    const [offline, setOffline] = useState<OfflineUser[] | null>(null);
    const [activeChannels, setActiveChannels] = useState<string[]>([]);
    const [currentChannel, setCurrentChannel] = useState(LOBBY);

    //THE CONVERSATIONS, KEYED BY THE OTHER PERSON'S ID, AND WHICH OF THEM THE MIDDLE COLUMN IS SHOWING.
    //A CONVERSATION IS OPEN BECAUSE SOMEBODY OPENED IT OR BECAUSE SOMETHING ARRIVED IN IT - THE SERVER
    //KNOWS NOTHING ABOUT ANY OF THIS, WHICH IS ALSO WHY IT LASTS EXACTLY AS LONG AS THE SESSION DOES
    const [dms, setDms] = useState<string[]>([]);
    const [openDm, setOpenDm] = useState<string | null>(null);
    const [directUnread, setDirectUnread] = useState<Map<string, number>>(new Map());
    const storedUnread = useRef(new Map<string, PrivateUnread>());
    const liveUnread = useRef(new Map<string, Set<number>>());
    const readPending = useRef(new Map<string, number>());
    const unreadNext = useRef<number | null>(null);
    const chatSession = useRef(0);
    const privatePage = useRef<{ cursor: number | null; pending: boolean }>({ cursor: null, pending: false });
    const readDirectRef = useRef<() => void>(() => {});
    const showDirectRef = useRef<(peer: { username: string } | null) => void>(() => {});
    const [selected, setSelected] = useState(0);
    const [dismissed, setDismissed] = useState(false);
    const [settings, setSettings] = useState<SettingsBox | null>(null);
    const [vocabulary, setVocabulary] = useState<{ kind: ArgValues; values: VocabularyValue[] }>({ kind: "free", values: [] });
    const [unread, setUnread] = useState(0);
    const [voice, setVoice] = useState<VoiceState>({ enabled: false, mic: false, users: [], speaker: null });
    const [screen, setScreen] = useState<ScreenState>({ sharing: false, monitor: null, sound: false });

    //WHOSE THE WINDOW'S FRAME IS - THE ONE THING THE PAGE IS TOLD ABOUT WHAT IT IS RUNNING ON. IT STARTS
    //AS THE ANSWER THAT DRAWS NOTHING, WHICH IS ALSO WHAT A BROWSER (WHERE THERE IS NO invoke) KEEPS
    const [chrome, setChrome] = useState<WindowChrome>("none");

    //THE SCREEN WINDOW: WHICH OF OURS TO SHARE, AND WHOSE TO WATCH. THE MONITORS ARE ENUMERATED WHEN IT
    //OPENS AND NOT KEPT - ONE PLUGGED IN MID-SESSION IS SUPPOSED TO SHOW UP WITHOUT A RECONNECT - AND THE
    //SHARERS ARE WHATEVER THE SERVER LAST ANSWERED: IT SAYS WHEN SOMEBODY STARTS, BUT WITH A NAME AND
    //NOT THE ID A ROW NEEDS, SO THE LIST IS STILL A PHOTOGRAPH OF THE MOMENT IT WAS ASKED FOR
    const [screensOpen, setScreensOpen] = useState(false);
    const [monitors, setMonitors] = useState<string[]>([]);
    const [sharers, setSharers] = useState<ScreenUser[]>([]);

    //WHETHER THE NEXT SHARE CARRIES SOUND
    const [shareSound, setShareSound] = useState(true);

    //WHOSE SCREEN THE PANE IS DRAWING, AND WHAT STOPPED IT FROM DRAWING ONE
    const [watching, setWatching] = useState<string | null>(null);
    const [viewerError, setViewerError] = useState("");

    //THE WATCHED SHARE'S SOUND MUTED, AND ITS MENU
    const [screenMuted, setScreenMuted] = useState(false);
    const screenHold = useHoldMenu<null>("pointer");

    //WHICH OF THE TWO THE MIDDLE COLUMN IS SHOWING WHILE A SCREEN IS BEING WATCHED, AND WHO IS DECODING IT
    const [view, setView] = useState<"chat" | "screen">("chat");
    const [decoding, setDecoding] = useState<"webview" | "bridge" | "">("");

    //THE MEMBER COLUMN IS A VIEW PREFERENCE AND NOT A SESSION FACT, SO IT SURVIVES A RECONNECT
    const [members, setMembers] = useState(true);

    //THE PICTURE BEING LOOKED AT, WHILE ONE IS. THE PANE DRAWS EVERY IMAGE SMALL ENOUGH TO READ AROUND -
    //A SHARED SCREENSHOT IS NOT LEGIBLE AT THAT SIZE, AND THIS IS WHERE IT IS ACTUALLY LOOKED AT
    const [lightbox, setLightbox] = useState<Viewed | null>(null);

    //WHILE IT IS ON ITS WAY OUT
    const [lightboxShut, setLightboxShut] = useState(false);

    //THE FADE, DRAWN BY HAND
    const roomRef = useRef<HTMLDivElement | null>(null);
    const lightboxCardRef = useRef<HTMLDivElement | null>(null);
    const fadeRef = useRef<{ frame: number | null; at: number }>({ frame: null, at: 0 });

    //AND HOW FAR INTO IT SOMEBODY HAS GONE: THE FACTOR, AND THE POINT OF THE PICTURE IT GREW OUT OF - A
    //ZOOM ANCHORED IN THE MIDDLE IS ONE THAT MOVES WHATEVER WAS BEING LOOKED AT OFF THE SCREEN. null IS
    //THE PICTURE AS IT ARRIVED, WHICH IS ALSO WHAT EVERY WAY OUT OF THE LIGHTBOX PUTS IT BACK TO
    const [zoom, setZoom] = useState<Zoom | null>(null);

    //THE PICTURE BEING DRAGGED UNDER A ZOOM, WRITTEN STRAIGHT ONTO THE ELEMENT: A PINCH PUTS OUT SIXTY
    //POSITIONS A SECOND AND REACT OWNS WHERE THE PICTURE *IS*, NOT WHERE IT IS BEING MOVED TO (THE
    //DRAWERS ARE DRAGGED THE SAME WAY). WHAT THE FINGERS SETTLE ON IS WHAT BECOMES STATE
    const zoomRef = useRef<HTMLDivElement | null>(null);
    const pinchRef = useRef<Pinch | null>(null);

    //THE TAP BEFORE THIS ONE, WHILE IT IS STILL RECENT ENOUGH TO BE HALF OF A PAIR, AND WHETHER TWO
    //FINGERS WERE EVER DOWN - WHICH MAKES THE WHOLE GESTURE A PINCH AND NOT A TAP, AND WHICH onPinchEnd
    //CANNOT ANSWER SINCE IT HAS DROPPED ITS OWN STATE BY THE TIME ANYTHING ELSE IS ASKED
    const tapRef = useRef<{ at: number; x: number; y: number } | null>(null);
    const pinchedRef = useRef(false);

    //THE LAST TAP ON A LINE, FOR THE DOUBLE TAP THAT HEARTS IT
    const lineTapRef = useRef<{ at: number; x: number; y: number; id: number } | null>(null);

    //AND ON A PICTURE, WITH ITS PENDING OPEN
    const pictureTapRef = useRef<{ at: number; x: number; y: number; id: number; timer: number } | null>(null);
    const waveTapRef = useRef<{ at: number; x: number; y: number; id: number; timer: number } | null>(null);

    //AND THE ONE FINGER MOVING A PICTURE THAT IS ALREADY ZOOMED, WITH THE ANCHOR IT STARTED FROM AND THE
    //ONE IT HAS GOT TO. A ZOOM IS ONLY HALF THE GESTURE - THE OTHER HALF IS LOOKING AROUND WHAT IT WENT
    //INTO, WHICH ON A PHONE IS A DRAG AND NOT A SECOND ZOOM SOMEWHERE ELSE
    const panRef = useRef<{ x: number; y: number; ox: number; oy: number; live: Zoom } | null>(null);
    const pannedRef = useRef(false);

    //WHETHER THIS PLATFORM HAS A CLIPBOARD THAT TAKES PIXELS AND A DIALOG TO ASK "WHERE" WITH. A PHONE
    //HAS NEITHER, AND ITS MENU IS THEREFORE THE ONE ITEM
    const [actions, setActions] = useState<PictureActions>({ copy: false, ask: false });

    //THE MENU A PICTURE OPENS - A RIGHT-CLICK, OR A HOLD ON A PHONE. IT IS THE GESTURE THE SERVER LISTS
    //ALREADY USE, WITH THE PICTURE ITSELF IN IT RATHER THAN AN ID: A LIVE ONE HAS NOT EVEN A HASH
    const pictureHold = useHoldMenu<HeldPicture>("pointer");

    //AND THE SAME GESTURE OVER A LINE OF TEXT, WHICH IS HOW COPYING IS ASKED FOR WHERE THERE IS NOTHING TO
    //HOVER WITH. IT IS AT THE POINTER FOR THE REASON THE PICTURE'S IS: A MESSAGE ROW IS THE WIDTH OF THE
    //PANE, AND A MENU BESIDE ONE WOULD OPEN OFF THE EDGE OF THE WINDOW
    const lineHold = useHoldMenu<ChatMessage>("pointer");

    //WHO HEARTED A LINE, OFF ITS HEART CHIP
    const heartsHold = useHoldMenu<ChatMessage>("pointer");

    //A ROW OF THE PINNED MESSAGES, WHICH IS A STORED LINE WHATEVER PANE IS IN FRONT
    const pinsHold = useHoldMenu<ChatMessage>("pointer");

    //EVERYBODY'S PROFILE BY NAME, AND THE PICTURES THEY NAME BY HASH
    const [profiles, setProfiles] = useState<Record<string, ProfileInfo>>({});
    const [avatars, setAvatars] = useState<Record<string, string>>({});
    const [profilesOff, setProfilesOff] = useState(false);

    //THE CARD A NAME OPENED, AND OUR OWN PROFILE BEING EDITED
    const [card, setCard] = useState<{ username: string; anchor: DOMRect | null } | null>(null);

    //THE CARD THE LAST PRESS CLOSED, AND WHEN
    const closedCardRef = useRef<{ username: string; at: number } | null>(null);
    const [editing, setEditing] = useState(false);

    //THE SERVER'S PICTURE BY HASH, EVERY ICON WE HOLD, AND AN UPLOAD OF OURS IN FLIGHT
    const [serverIcon, setServerIcon] = useState<string | null>(null);
    const [icons, setIcons] = useState<Record<string, IconSource[]>>({});
    const [uploadingIcon, setUploadingIcon] = useState(false);
    const iconHashRef = useRef<string | null>(null);
    const iconsAskedRef = useRef<Set<string>>(new Set());

    //THE LANGUAGE, SO A SWITCH REDRAWS EVERYTHING
    const [, setLanguageCode] = useState("");

    //THE SIXTEEN COLORS, AND THE TWO THE SERVER HOLDS FOR US
    const [colorChoices, setColorChoices] = useState<VocabularyValue[]>([]);
    const [ownColors, setOwnColors] = useState<{ name: number | null; message: number | null }>({ name: null, message: null });

    //THE /account FORM, WHILE UP
    const [account, setAccount] = useState<AccountBox | null>(null);
    const [uploadingAvatar, setUploadingAvatar] = useState(false);

    //WHO IS WRITING HERE, AND UNTIL WHEN WE BELIEVE IT
    const [typingUsers, setTypingUsers] = useState<Record<string, number>>({});

    //FILES ON THEIR WAY, BY UID
    const attachmentTransfers = useRef(new Set<string>());
    const [transfers, setTransfers] = useState<Record<string, TransferInfo>>({});

    //NAMES ALREADY ASKED ABOUT, AND THE AVATAR HASHES WORTH KEEPING
    const askedRef = useRef<Set<string>>(new Set());
    const avatarHashRef = useRef<Set<string>>(new Set());

    //THE LOBBY'S PAGING, AND THE SCROLL TO KEEP ACROSS A PREPEND
    const pageRef = useRef<{ cursor: number | null; pending: boolean }>({ cursor: null, pending: false });
    const keepScrollRef = useRef<{ height: number; top: number } | null>(null);

    //THE ROW BEING READ, AND WHERE IT STOOD IN THE PANE
    const anchorRef = useRef<{ row: HTMLElement; at: number } | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const resizeRef = useRef<ResizeObserver | null>(null);

    //WHAT THE BRIDGE WAS LAST TOLD ABOUT THE COMPOSER
    const typingRef = useRef({ active: false, at: 0 });

    //WHAT IS UP FOR DOWNLOAD, WHILE THE WINDOW SHOWING IT IS OPEN, AND WHAT IS BEING LOOKED FOR IN IT
    const [files, setFiles] = useState<FileOwner[] | null>(null);
    const [filter, setFilter] = useState("");

    //WHAT IS PINNED, WHILE THE WINDOW SHOWING IT IS OPEN
    const [pins, setPins] = useState<ChatMessage[] | null>(null);

    //THE NAME OF THE CHANNEL BEING MADE, WHILE ONE IS BEING MADE. THERE IS NO COMMAND FOR CREATING ONE -
    //A CHANNEL IS WHEREVER SOMEBODY IS STANDING, SO THIS IS /channel WITH A NAME NOBODY IS IN YET
    const [creating, setCreating] = useState<string | null>(null);

    //THE PHONE LAYOUT, AND WHICHEVER SIDEBAR IS SLID OVER THE CONVERSATION RIGHT NOW. NEITHER OF THEM
    //MEANS ANYTHING ON A WIDE WINDOW, WHERE BOTH COLUMNS SIMPLY STAND WHERE THEY ARE
    const narrow = useNarrow();

    //AND WHETHER WHAT IS POINTING AT THE WINDOW CAN HOVER, WHICH IS WHAT DECIDES A GESTURE RATHER THAN A
    //LAYOUT - SEE zoomPicture. THE TWO ARE ALMOST ALWAYS THE SAME ANSWER AND ARE NOT THE SAME QUESTION
    const touchPointer = useTouch();
    const [drawer, setDrawer] = useState<"left" | "right" | null>(null);

    //THE LINES ALREADY SENT. IT IS A REF AND NOT STATE BECAUSE NOTHING IS DRAWN FROM IT - IT IS READ AND
    //WRITTEN BY ONE KEYPRESS AT A TIME, AND A RE-RENDER PER ARROW WOULD BE ONE PER RECALLED LINE ANYWAY
    const historyRef = useRef<History>(newHistory());
    const directHistories = useRef(new Map<string, History>());
    const inputHistory = () =>
    {
        const peer = openDmRef.current;
        if (!peer) return historyRef.current;
        const history = directHistories.current.get(peer) ?? newHistory();
        directHistories.current.set(peer, history);
        return history;
    };

    const paneRef = useRef<HTMLDivElement>(null);
    const selectedRef = useRef<HTMLDivElement>(null);
    const settingsRef = useRef<HTMLDivElement>(null);
    const filesRef = useRef<HTMLDivElement>(null);
    const pinsRef = useRef<HTMLDivElement>(null);
    const addRef = useRef<HTMLDivElement>(null);
    const accountRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    const settingsRowRef = useRef<HTMLDivElement>(null);
    const pickerRowRef = useRef<HTMLDivElement>(null);
    const addressRef = useRef("");

    //THE ENTRY THIS DIAL BELONGS TO, AND WHAT IS LEFT OF ITS STORED IDENTITY TO ANSWER THE SERVER WITH.
    //A CREDENTIAL IS CONSUMED AS IT IS SENT, SO ONE THE SERVER REFUSED IS ASKED FOR RATHER THAN RESENT
    const entryRef = useRef<StoredServer | null>(null);
    const credsRef = useRef({ username: "", password: "" });

    //AND WHAT ACTUALLY GOT US IN, WHICHEVER OF THE TWO IT CAME FROM - THAT IS WHAT IS WORTH REMEMBERING
    const typedRef = useRef({ username: "", password: "" });

    const passwordPending = useRef<{ password: string; resolve: () => void; reject: (error: Error) => void } | null>(null);
    const renamePending = useRef<{ resolve: () => void; reject: (error: Error) => void } | null>(null);

    //WHAT THE SERVER CALLS ITSELF, WHERE TO GO ONCE THIS SOCKET IS GONE, AND WHETHER ANYTHING HAS BEEN
    //DIALLED AT ALL - THE LIST IS READ ONCE AT STARTUP, AND StrictMode READS IT TWICE
    const serverNameRef = useRef("");
    const switchRef = useRef<StoredServer | null>(null);

    //THE TRIES LEFT ON A SESSION THAT DROPPED BY ITSELF, AND THE WAIT BEFORE THE NEXT ONE
    const retryRef = useRef<{ left: number; timer: number | null }>({ left: 0, timer: null });
    const loginInputRef = useRef<HTMLInputElement>(null);
    const chatInputRef = useRef<HTMLTextAreaElement>(null);

    //THE EVENT LISTENER IS REGISTERED ONCE, SO IT READS THE CHANNEL THROUGH A REF - A CAPTURED ONE
    //WOULD BE WHATEVER IT WAS WHEN THE SESSION STARTED
    const currentChannelRef = useRef(currentChannel);

    //AND SO IS THE CONVERSATION IN FRONT: A LINE THAT LANDS IN THE ONE BEING READ IS NOT UNREAD
    const openDmRef = useRef(openDm);

    //THE PANE FOLLOWS THE BOTTOM ONLY WHILE IT IS ALREADY THERE; SCROLLING UP PARKS IT AND COUNTS
    //WHAT ARRIVES, WHICH IS WHAT THE "↓ n new" IN THE BOTTOM BORDER IS
    const pinnedRef = useRef(true);

    //WHETHER ANYBODY IS ACTUALLY LOOKING AT THE GLASS. ON A PHONE THAT IS THE ACTIVITY BEING BACKGROUNDED,
    //WHICH REACHES THE PAGE AS visibilitychange - AND blur IS WATCHED BESIDE IT BECAUSE THE TWO ARE NOT
    //THE SAME EVENT EVERYWHERE, AND A NOTIFICATION MISSED IS WORSE THAN ONE TOO MANY
    const awayRef = useRef(false);

    //AND WHERE A TAPPED NOTIFICATION GOES, WHICH IS THIS RENDER'S ANSWER AND NOT THE FIRST ONE'S - THE
    //LISTENER THAT ASKS FOR IT IS REGISTERED ONCE, THE WAY THE BRIDGE'S IS
    const jumpRef = useRef<(key: string) => void>(() => {});

    //AND OUR OWN NAME, WHICH THE LISTENER NEEDS FOR THE SAME REASON: THE SERVER BROADCASTS A CHANNEL LINE
    //TO EVERYBODY IN IT, THE ONE WHO SAID IT INCLUDED, AND NOBODY WANTS TO BE TOLD WHAT THEY JUST TYPED
    const usernameRef = useRef("");

    //AND THE ROSTER, WHICH IS WHERE A LEAVER'S NAME AND COLOR COME FROM - THE PACKET NAMES ONLY THE ID
    const usersRef = useRef<OnlineUser[]>([]);

    //AND THE PANES, WHERE A REPLY'S TARGET IS LOOKED UP
    const panesRef = useRef<Record<string, PaneEntry[]>>({});

    useEffect(() =>
    {
        currentChannelRef.current = currentChannel;
    }, [currentChannel]);

    //AND THE FLAG THAT SAYS WHETHER THE WINDOW IS BEING LOOKED AT, KEPT AS A REF FOR THE SAME REASON THE
    //CHANNEL IS: THE EVENT LISTENER IS REGISTERED ONCE AND WOULD CAPTURE A STALE ANSWER OTHERWISE
    useEffect(() =>
    {
        //AND COMING BACK IS ALSO WHERE A TAPPED NOTIFICATION IS COLLECTED: THE ACTIVITY IS ALREADY UP
        //BEFORE THE PAGE IS AWAKE TO HEAR ABOUT IT, SO THE KEY IS PARKED ON THE ANDROID SIDE AND TAKEN
        //FROM HERE. IT ANSWERS NOTHING EVERYWHERE ELSE
        const resumed = () =>
        {
            readDirectRef.current();
            invoke<string | null>("notification_target")
                .then((key) => { if (key) jumpRef.current(key); })
                .catch(() => {});
        };

        const hidden = () => { awayRef.current = document.hidden; if (!document.hidden) resumed(); };
        const blur = () => { awayRef.current = true; };
        const focus = () => { awayRef.current = false; resumed(); };

        hidden();

        //A COLD START IS A TAP TOO - THE APP WAS NOT RUNNING, AND THE KEY CAME IN ON THE LAUNCH ITSELF
        resumed();

        document.addEventListener("visibilitychange", hidden);
        window.addEventListener("blur", blur);
        window.addEventListener("focus", focus);

        return () =>
        {
            document.removeEventListener("visibilitychange", hidden);
            window.removeEventListener("blur", blur);
            window.removeEventListener("focus", focus);
        };
    }, []);

    //THE ICONS THE LIST KEEPS, READ OFF THE DISK ONCE EACH
    useEffect(() =>
    {
        for (const server of servers)
        {
            const hash = server.icon;

            if (!hash || iconsAskedRef.current.has(hash)) continue;

            iconsAskedRef.current.add(hash);

            invoke<IconSource[]>("get_server_icon", { hash })
                .then((sources) => { if (sources.length) setIcons((previous) => ({ ...previous, [hash]: sources })); })
                .catch(() => {});
        }
    }, [servers]);

    //A DRAWER IS A NARROW WINDOW'S IDEA ONLY. DRAGGING THE WINDOW WIDE PUTS THE COLUMNS BACK WHERE THEY
    //BELONG, AND A DRAWER LEFT OPEN BEHIND THEM WOULD BE A PANEL FLOATING OVER ITS OWN TWIN
    useEffect(() => { if (!narrow) setDrawer(null); }, [narrow]);

    //AN OPEN DRAWER PUTS THE KEYBOARD AWAY
    useEffect(() =>
    {
        if (drawer !== null && document.activeElement === chatInputRef.current) chatInputRef.current?.blur();
    }, [drawer]);

    useEffect(() =>
    {
        usernameRef.current = username;
    }, [username]);

    useEffect(() =>
    {
        usersRef.current = users;
    }, [users]);

    useEffect(() =>
    {
        if (!popupMessage) return;

        const timer = setTimeout(() => setPopupMessage(""), 3500);
        return () => clearTimeout(timer);
    }, [popupMessage]);

    useEffect(() =>
    {
        //A SOFT KEYBOARD IS HALF THE SCREEN, AND ON THE CONNECT SCREEN THE OTHER HALF IS THE LIST OF
        //SERVERS TO PICK FROM - SO ON A PHONE IT OPENS WHEN THE FIELD IS TAPPED, LIKE THE COMPOSER
        if (connecting || narrow || uiState === "connected") return;

        //THE FIELD IS REPLACED BETWEEN THE IDENTITY STEPS, SO THE FOCUS HAS TO FOLLOW IT
        const timer = setTimeout(() => loginInputRef.current?.focus(), 10);
        return () => clearTimeout(timer);
    }, [uiState, connecting, narrow]);

    const connected = uiState === "connected";

    //THE LISTENER READS IT
    const connectedRef = useRef(false);
    connectedRef.current = connected;

    //THE PICTURE GETS THE WHOLE WINDOW. A SCREEN IS SOMEBODY'S WHOLE MONITOR, AND EVERY COLUMN LEFT
    //STANDING BESIDE IT IS TAKEN OFF THE ONLY THING ANYBODY IS LOOKING AT
    const theater = connected && watching !== null && view === "screen";

    //THE SERVER'S OWN CONFIG IS BEHIND A ROLE, AND THE COMMAND LIST IS ALREADY FILTERED BY THE ONE THE
    //SERVER GRANTED US - SO THE DOOR IS DRAWN EXACTLY WHERE THERE IS SOMETHING BEHIND IT
    const canServerSettings = commands.some((command) => command.name === "server"
        && command.subcommands.some((sub) => sub.triggers.includes("settings")));

    //KICK, THE BANS AND THE RANKS, THE SAME WAY
    const serverAction = (name: string) => commands.some((command) => command.name === "server"
        && command.subcommands.some((sub) => sub.name === name));
    const moderation = { kick: serverAction("kick"), ban: serverAction("ban"), banip: serverAction("banip"), role: serverAction("role") };

    //AND THE CALL AND THE SCREEN SHARE ARE ASKED THE SAME WAY. THE ANDROID BUILD IS COMPILED WITHOUT
    //client_voice/client_screen, SO THE COMMANDS THEY WOULD BE DRIVEN THROUGH ARE NOT IN THE LIST AT ALL -
    //WHICH MAKES THE COMMAND LIST THE ONE HONEST ANSWER TO "CAN THIS BUILD DO IT", ON EITHER PLATFORM
    const hasVoice = commands.some((command) => command.name === "voice");
    const hasAccount = commands.some((command) => command.name === "account");
    const hasScreens = commands.some((command) => command.name === "screens");
    const hasRecord = commands.some((command) => command.name === "record");

    //PINNING IS MODERATION'S, AND THE LIST SAYS WHETHER OURS HAS IT
    const hasPin = commands.some((command) => command.name === "pin");

    //AND THE PINNED LIST IS EVERYBODY'S
    const hasPins = commands.some((command) => command.name === "pins");

    //AND NO DRAWER SURVIVES THE PICTURE TAKING THE WHOLE SCREEN
    useEffect(() => { if (theater) setDrawer(null); }, [theater]);

    //WHOEVER THE MIDDLE COLUMN IS TALKING TO, WHILE IT IS A PERSON AND NOT A CHANNEL
    const dm = openDm === null ? null : { username: openDm };

    const pane = paneByChannel[dm ? directPane(dm.username) : currentChannel] ?? [];

    panesRef.current = paneByChannel;

    //THE MESSAGE BEING ANSWERED
    const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);

    //THE MESSAGE BEING REWORDED, AND THE DRAFT IT PUT ASIDE
    const [editTarget, setEditTarget] = useState<ChatMessage | null>(null);
    const editRef = useRef<ChatMessage | null>(null);
    const draftRef = useRef("");

    editRef.current = editTarget;

    //CLIPS' WAVEFORMS, AND OUR RECORDING SO FAR (MS)
    const [waveforms, setWaveforms] = useState<Record<string, Waveform>>({});
    const [recording, setRecording] = useState<number | null>(null);
    const recordingRef = useRef<number | null>(null);
    const recordPressRef = useRef<number | null>(null);

    recordingRef.current = recording;

    //ONLY IN THE PANE IT WAS PICKED IN
    useEffect(() =>
    {
        setReplyTo(null);
        stopEditing();
    }, [currentChannel, openDm, connected]);

    //THE ROW IN THE MIDDLE OF THE VIEW
    const noteAnchor = () =>
    {
        const node = paneRef.current;
        const rows = contentRef.current?.children;

        anchorRef.current = null;

        //HIDDEN, SO THERE IS NOTHING TO MEASURE
        if (!node || !rows || rows.length === 0 || node.clientHeight === 0) return;

        const middle = node.scrollTop + node.clientHeight / 2;

        let low = 0;
        let high = rows.length - 1;

        while (low < high)
        {
            const half = (low + high) >> 1;
            const row = rows[half] as HTMLElement;

            if (row.offsetTop + row.offsetHeight > middle) high = half;
            else low = half + 1;
        }

        const row = rows[low] as HTMLElement;

        anchorRef.current = { row, at: row.offsetTop };
    };

    //WHATEVER GREW ABOVE IT, THE ANCHOR STAYS WHERE IT WAS ON SCREEN
    const holdAnchor = (follow: boolean) =>
    {
        const node = paneRef.current;
        const anchor = anchorRef.current;

        if (!node) return;

        if (node.clientHeight === 0) anchorRef.current = null;
        else if (pinnedRef.current)
        {
            if (follow) node.scrollTop = node.scrollHeight;
        }
        else if (anchor && anchor.row.isConnected)
        {
            const moved = anchor.row.offsetTop - anchor.at;

            if (moved !== 0) node.scrollTop += moved;
        }

        noteAnchor();
    };

    //THE PANE'S CONTENT, WATCHED FOR ANYTHING CHANGING SIZE
    const watchContent = useCallback((node: HTMLDivElement | null) =>
    {
        if (node === contentRef.current) return;

        resizeRef.current?.disconnect();
        resizeRef.current = null;
        contentRef.current = node;

        if (!node) return;

        resizeRef.current = new ResizeObserver(() => holdAnchor(true));
        resizeRef.current.observe(node);
    }, []);

    const paneKeyRef = useRef("");

    //AN OLDER PAGE WENT IN ABOVE, SO THE VIEW STAYS ON WHAT IT WAS SHOWING
    useLayoutEffect(() =>
    {
        const kept = keepScrollRef.current;
        const node = paneRef.current;

        keepScrollRef.current = null;

        if (kept && node) node.scrollTop = kept.top + (node.scrollHeight - kept.height);

        //ROWS MOVED UNDER THE ANCHOR, SO IT IS PICKED AGAIN
        const key = openDm === null ? `#${currentChannel}` : `@${openDm}`;

        if (kept || key !== paneKeyRef.current) noteAnchor();
        else holdAnchor(false);

        paneKeyRef.current = key;
    }, [paneByChannel, dms, currentChannel, openDm]);

    useEffect(() =>
    {
        if (!pinnedRef.current) return;

        const node = paneRef.current;
        if (node) node.scrollTop = node.scrollHeight;
    }, [paneByChannel, currentChannel, dms, openDm]);

    //THE TOP OF THE LOBBY IS IN SIGHT, SO THE PAGE ABOVE IT IS ASKED FOR (tui/state.rs::load_visible)
    const maybePage = () =>
    {
        const node = paneRef.current;
        const peer = openDmRef.current;
        const page = peer ? privatePage.current : pageRef.current;

        if (!node || page.cursor === null || page.pending) return;
        if (!peer && currentChannelRef.current !== LOBBY) return;
        if (node.scrollTop >= node.clientHeight * (PRELOAD_SCREENS + 1)) return;

        page.pending = true;
        invoke(peer ? "request_private_history" : "request_history", { before: page.cursor })
            .catch(() => { page.pending = false; });
    };

    useEffect(() => { maybePage(); });

    //NOBODY WHO STOPPED RESTATING IT IS STILL WRITING
    useEffect(() =>
    {
        if (Object.keys(typingUsers).length === 0) return;

        const timer = window.setInterval(() =>
        {
            const now = Date.now();

            setTypingUsers((previous) =>
            {
                const kept = Object.entries(previous).filter(([, until]) => until > now);

                return kept.length === Object.keys(previous).length ? previous : Object.fromEntries(kept);
            });
        }, 1000);

        return () => window.clearInterval(timer);
    }, [typingUsers]);

    //THE SCROLLBACK OF A CHANNEL NOBODY IS IN ANY MORE IS NOT WORTH KEEPING. WHICH ONES THOSE ARE IS THE
    //ROSTER'S ANSWER AND THE TWO CHANNEL EVENTS', NOT THIS EFFECT'S - A ROSTER IS SENT AT LOGIN AND ASKED
    //FOR BY /list, AND NOTHING SAYS WHO MOVED WHERE IN BETWEEN
    useEffect(() =>
    {
        const channels = new Set(activeChannels);
        channels.add(LOBBY);

        setPaneByChannel((previous) =>
        {
            const next = { ...previous };
            let changed = false;

            for (const channel in next)
            {
                if (channel.startsWith(DIRECT_PANE_PREFIX)) continue;

                if (channel !== currentChannelRef.current && !channels.has(channel))
                {
                    delete next[channel];
                    changed = true;
                }
            }

            return changed ? next : previous;
        });
    }, [activeChannels]);

    //A LINE ON ITS WAY INTO A PANE. A PICTURE THAT CAME WITH ITS OWN BYTES IS SIMPLY DRAWN; ONE THAT WAS
    //ONLY NAMED IS A CAPTION, AND WHICH OF THE TWO IT IS DECIDES NOTHING - WHAT DOES IS WHETHER THE
    //PICTURE IS ALREADY ON ITS WAY (waiting), IN THE CACHE AND A LOOK AWAY (deferred), OR SOMETHING TO
    //ASK FOR - absent, WHICH IS THE ONE THAT CARRIES THE [ show ] BUTTON
    const entryFor = (message: ChatMessage): Extract<PaneEntry, { entry: "message" }> =>
    {
        const image = message.image;

        if (!image || image.source) return { entry: "message", message };

        return { entry: "message", message, picture: image.state };
    };

    const push = (...entries: PaneEntry[]) => pushTo(currentChannelRef.current, ...entries);

    //INTO ONE CHANNEL'S PANE, IN FRONT OR PARKED
    const pushTo = (channel: string, ...entries: PaneEntry[]) =>
    {
        setPaneByChannel((previous) => ({ ...previous, [channel]: [...(previous[channel] ?? []), ...entries] }));

        //THE COUNT IN THE BOTTOM BORDER IS ABOUT THE PANE BEING LOOKED AT, AND A CONVERSATION IN FRONT
        //MEANS THIS IS NOT IT
        if (channel !== currentChannelRef.current) return;
        if (!pinnedRef.current && openDmRef.current === null) setUnread((previous) => previous + entries.length);
    };

    //THE PROFILES OF NAMES NOT ASKED ABOUT YET, QUIETLY
    const requestProfiles = (names: string[]) =>
    {
        const fresh = Array.from(new Set(names)).filter((name) => name && !askedRef.current.has(name));

        if (fresh.length === 0) return;

        fresh.forEach((name) => askedRef.current.add(name));

        invoke("request_profiles", { usernames: fresh, first: false }).catch(() => {});
    };

    const stoppedTyping = (name: string) =>
    {
        setTypingUsers((previous) =>
        {
            if (!(name in previous)) return previous;

            const next = { ...previous };
            delete next[name];

            return next;
        });
    };

    const refreshDirectUnread = () =>
    {
        const counts = new Map<string, number>();
        for (const [peer, { count }] of storedUnread.current) counts.set(peer, count);
        for (const [peer, ids] of liveUnread.current) counts.set(peer, (counts.get(peer) ?? 0) + ids.size);
        setDirectUnread(counts);
    };

    const renameUser = (previous: string, name: string) =>
    {
        if (previous === name) return;

        stoppedTyping(previous);
        askedRef.current.delete(previous);
        setProfiles((profiles) =>
        {
            if (!Object.prototype.hasOwnProperty.call(profiles, previous)) return profiles;
            const next = { ...profiles, [name]: { ...profiles[previous], username: name } };
            delete next[previous];
            return next;
        });
        setCard((card) => card?.username === previous ? { ...card, username: name } : card);
        setWatching((watching) => watching === previous ? name : watching);

        if (openDmRef.current === previous)
        {
            openDmRef.current = name;
            setOpenDm(name);
        }
        setDms((peers) => [...new Set(peers.map((peer) => peer === previous ? name : peer))]);

        const stored = storedUnread.current.get(previous);
        if (stored) storedUnread.current.set(name, stored);
        storedUnread.current.delete(previous);
        const live = liveUnread.current.get(previous);
        if (live) liveUnread.current.set(name, new Set([...(liveUnread.current.get(name) ?? []), ...live]));
        liveUnread.current.delete(previous);
        readPending.current.delete(previous);
        refreshDirectUnread();

        const renameMessage = (message: ChatMessage): ChatMessage =>
        {
            const author = !message.webhook && message.username === previous;
            const peer = message.direct?.username === previous ? { ...message.direct, username: name } : message.direct;
            const hearts = message.hearts.includes(previous)
                ? [...new Set(message.hearts.map((heart) => heart === previous ? name : heart))]
                : message.hearts;

            if (!author && peer === message.direct && hearts === message.hearts) return message;
            return { ...message, username: author ? name : message.username, direct: peer, hearts };
        };
        setReplyTo((message) => message && renameMessage(message));
        setPaneByChannel((panes) =>
        {
            const next = { ...panes };
            const oldKey = directPane(previous);
            const newKey = directPane(name);
            if (next[oldKey])
            {
                const pane = next[newKey] ?? [];
                const ids = new Set(pane.flatMap((entry) => entry.entry === "message" ? [entry.message.message_id] : []));
                next[newKey] = [...next[oldKey].filter((entry) => entry.entry !== "message" || !ids.has(entry.message.message_id)), ...pane];
                delete next[oldKey];
            }

            for (const [key, pane] of Object.entries(next))
            {
                next[key] = pane.map((entry) =>
                {
                    if (entry.entry !== "message") return entry;
                    const message = renameMessage(entry.message);
                    return message === entry.message ? entry : { ...entry, message };
                });
            }
            return next;
        });
    };

    const readVisibleDirect = () =>
    {
        const peer = openDmRef.current;
        if (!peer || !connected || view !== "chat" || (narrow && drawer !== null) || awayRef.current ||
            !pinnedRef.current || !paneRef.current || settings || files || pins) return;

        const pane = panesRef.current[directPane(peer)] ?? [];
        const stored = storedUnread.current.get(peer);
        const live = liveUnread.current.get(peer);
        if (live?.size && [...live].every((id) => findMessage(pane, id)))
        {
            liveUnread.current.delete(peer);
            refreshDirectUnread();
        }

        if (!stored || readPending.current.has(peer) || !findMessage(pane, stored.newest)) return;
        readPending.current.set(peer, stored.newest);
        invoke("read_private", { peer, through: stored.newest }).catch(() => readPending.current.delete(peer));
    };
    readDirectRef.current = readVisibleDirect;

    useEffect(readVisibleDirect, [paneByChannel, openDm, directUnread, connected, view, drawer, narrow, settings, files, pins]);

    const mergeDirect = (messages: ChatMessage[], replayed: boolean) =>
    {
        const byPeer = new Map<string, Extract<PaneEntry, { entry: "message" }>[]>();
        for (const message of messages)
        {
            const peer = message.direct!;

            const key = directPane(peer.username);
            const entries = byPeer.get(key) ?? [];
            entries.push({ ...entryFor(message), replayed });
            byPeer.set(key, entries);
        }

        setDms((previous) => [...new Set([...previous, ...messages.map((message) => message.direct!.username)])]);
        setPaneByChannel((previous) =>
        {
            const next = { ...previous };
            for (const [key, entries] of byPeer)
            {
                const pane = previous[key] ?? [];
                const known = new Set(pane.map((entry) => entry.entry === "message" ? entry.message.message_id : null));
                const additions = entries.filter((entry) => !known.has(entry.message.message_id));
                next[key] = [...pane, ...additions].sort((a, b) =>
                    (a.entry === "message" ? a.message.message_id ?? 0 : 0) -
                    (b.entry === "message" ? b.message.message_id ?? 0 : 0));
            }
            return next;
        });
    };

    const pushDirect = (peer: DirectPeer, message: ChatMessage) =>
    {
        const reading = openDmRef.current === peer.username;
        mergeDirect([message], false);

        const id = message.message_id;
        if (peer.outgoing || id === null) return;
        if (peer.persistent)
        {
            const next = unreadNext.current;
            if (next !== null && id < next) return;
            const previous = storedUnread.current.get(peer.username);
            storedUnread.current.set(peer.username, { count: (previous?.count ?? 0) + 1, newest: Math.max(previous?.newest ?? id, id) });
        }
        else
        {
            const ids = liveUnread.current.get(peer.username) ?? new Set<number>();
            ids.add(id);
            liveUnread.current.set(peer.username, ids);
        }
        refreshDirectUnread();
        if (reading && !pinnedRef.current) setUnread((previous) => previous + 1);
    };

    //A LINE NOBODY IS LOOKING AT, PUT WHERE THEY WILL SEE IT. IT IS EVERY PLATFORM'S QUESTION AND THE SAME
    //ONE ON ALL OF THEM - A PHONE WITH THE APP OFF SCREEN AND A DESKTOP WITH ITS WINDOW IN THE TRAY ARE BOTH
    //A SESSION RUNNING WITH NOBODY WATCHING IT - AND ONLY **HOW** IT IS POSTED IS THE PLATFORM'S OWN
    //(notify_message). IT IS ASKED HERE BECAUSE THIS SIDE IS THE ONLY ONE THAT KNOWS **WHERE** A LINE LANDED
    //AND WHERE ANYBODY IS READING: THE BRIDGE FILES EVERY MESSAGE INTO WHATEVER PANE IS CURRENT AND HAS NO
    //IDEA WHICH THAT IS. TWO THINGS EARN ONE: THE WINDOW IS AWAY, OR THE LINE LANDED SOMEWHERE ELSE THAN THE
    //PANE BEING READ - A DM WHILE A CHANNEL IS OPEN, A CHANNEL WHILE A CONVERSATION IS. WHAT NOBODY SAID (A
    //JOIN, A NOTICE, THIS CLIENT'S OWN NARRATION) IS NOT NEWS, AND NEITHER IS THE ECHO OF ONE WE SENT
    const notifyMessage = (message: ChatMessage, room: string) =>
    {
        if (message.kind !== "user" && message.kind !== "private") return;
        if (message.direct?.outgoing) return;

        const peer = message.direct;

        //THE SERVER BROADCASTS A CHANNEL LINE TO THE WHOLE CHANNEL, INCLUDING WHOEVER SENT IT
        if (!peer && !message.webhook && message.username === usernameRef.current) return;

        const reading = peer ? openDmRef.current === peer.username : openDmRef.current === null && room === currentChannelRef.current;

        if (reading && !awayRef.current) return;

        const channel = room || "lobby";

        //ONE KEY PER CONVERSATION, SO SOMEBODY WRITING FIVE TIMES REPLACES THEIR OWN LINE IN THE SHADE
        //RATHER THAN STACKING FIVE OF THEM
        const key = peer ? `dm:${peer.username}` : `channel:${room}`;
        const title = peer ? peer.username : `#${channel}`;
        const said = message.voice ? t("message.voice", { username: message.username, duration: clock(message.voice.duration) }) : message.text;
        const author = message.webhook ? `${message.username} (${t("chat.webhook")})` : message.username;
        const body = peer || message.voice ? said : `${author}: ${said}`;

        invoke("notify_message", { key, title, body }).catch(() => {});
    };

    //A REPLY TO ONE OF OURS
    const answersUs = (message: ChatMessage) =>
    {
        if (message.reply === null) return false;

        const target = findMessage(panesRef.current[LOBBY] ?? [], message.reply);

        return target !== null && !target.webhook && target.username === usernameRef.current
            && (message.webhook || message.username !== usernameRef.current);
    };

    //THE COLUMN TURNS TO ONE PERSON, OR BACK TO THE CHANNEL. EITHER WAY IT IS ANOTHER PANE WITH ANOTHER
    //BOTTOM, SO WHAT WAS COUNTED AGAINST THE LAST ONE IS NOT WHAT IS UNREAD IN THIS ONE
    const showDirect = (peer: { username: string } | null) =>
    {
        const name = peer?.username ?? null;
        if (name) setDms((previous) => previous.includes(name) ? previous : [...previous, name]);
        if (openDmRef.current !== name)
        {
            setReplyTo(null);
            stopEditing();
            setChatInput("");
        }

        openDmRef.current = name;
        setOpenDm(name);
        setView("chat");
        pinnedRef.current = true;
        setUnread(0);

        if (!narrow) chatInputRef.current?.focus();
    };
    showDirectRef.current = showDirect;

    const closeDirect = (name: string) =>
    {
        setDms((previous) => previous.filter((peer) => peer !== name));
        if (openDmRef.current === name) showDirect(null);
    };

    const refreshCommands = () =>
    {
        invoke<CommandInfo[]>("get_commands").then(setCommands).catch(console.error);
    };

    //EVERYTHING THE SESSION BUILT UP GOES AWAY WITH IT
    const resetSession = (reason: string) =>
    {
        chatSession.current += 1;
        openDmRef.current = null;
        setUiState("server_select");
        setConnecting(false);
        setErrorMsg(reason);
        setHint("");

        //THE BOX COMES BACK AT THE ADDRESS STEP WITH THE ADDRESS STILL IN IT, SO THE NEXT TRY (HERE OR
        //ELSEWHERE) IS ONE KEYSTROKE AWAY
        setInputValue(addressRef.current);
        setChatInput("");
        setPaneByChannel({});
        setUsers([]);
        setOffline(null);
        bannedUsers.current.clear();
        setUploadChoice(null);
        setActiveChannels([]);
        setCurrentChannel(LOBBY);
        setDms([]);
        setDirectUnread(new Map());
        storedUnread.current.clear();
        liveUnread.current.clear();
        readPending.current.clear();
        unreadNext.current = null;
        privatePage.current = { cursor: null, pending: false };
        directHistories.current.clear();
        setOpenDm(null);
        setCommands([]);
        setTofu(null);
        setTofuTyped("");
        setSettings(null);
        setServerName("");
        setUsername("");
        setRole("user");
        setUnread(0);
        setVoice({ enabled: false, mic: false, users: [], speaker: null });
        setScreen({ sharing: false, monitor: null, sound: false });
        setScreensOpen(false);
        setMonitors([]);
        setSharers([]);
        setWatching(null);
        setViewerError("");
        setScreenMuted(false);
        setRecording(null);
        setWaveforms({});
        setPlayback(null, 0, false);
        setView("chat");
        setDecoding("");
        setCreating(null);
        setFiles(null);
        setPins(null);
        setProfiles({});
        setAvatars({});
        passwordPending.current?.reject(new Error(reason));
        passwordPending.current = null;
        renamePending.current?.reject(new Error(reason));
        renamePending.current = null;
        setProfilesOff(false);
        setCard(null);
        setEditing(false);
        setAccount(null);
        setUploadingAvatar(false);
        setServerIcon(null);
        setUploadingIcon(false);
        setOwnColors({ name: null, message: null });
        setTypingUsers({});
        attachmentTransfers.current.clear();
        setTransfers({});

        askedRef.current = new Set();
        avatarHashRef.current = new Set();
        iconHashRef.current = null;
        pageRef.current = { cursor: null, pending: false };
        typingRef.current = { active: false, at: 0 };

        pinnedRef.current = true;
        historyRef.current = { entries: [], pos: 0, stash: null, prefix: null };
    };

    //AN ID NOBODY BUT THIS WINDOW EVER READS - IT IS ONLY EVER COMPARED WITH ITSELF, SO THE SAME ADDRESS
    //TWICE IS TWO ACCOUNTS ON ONE SERVER RATHER THAN ONE ROW FIGHTING OVER ITSELF
    const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

    //DIAL ONE ENTRY OF THE LIST. WHATEVER IT HAS STORED IS PUT WHERE THE IDENTITY STEPS WILL FIND IT,
    //AND WHAT IT HAS NOT IS SIMPLY ASKED FOR THE WAY IT ALWAYS WAS
    const dial = (server: StoredServer) =>
    {
        entryRef.current = server;
        credsRef.current = { username: server.username, password: server.password ?? "" };
        typedRef.current = { username: "", password: "" };
        serverNameRef.current = "";

        setDialing(server);
        setAddress(server.address);
        addressRef.current = server.address;
        setUsername(server.username);
        setServerName(server.name ?? "");
        setServerIcon(server.icon ?? null);
        iconHashRef.current = server.icon ?? null;
        setUiState("server_select");
        setInputValue("");
        setErrorMsg("");
        setHint("");
        setConnecting(true);

        invoke("connect_to_server", { address: server.address }).catch((error: unknown) =>
        {
            setErrorMsg(String(error));

            //A TRY THAT NEVER REACHED THE SERVER IS STILL A TRY - THE NEXT ONE IS ARMED FROM HERE TOO
            if (!armRetry()) setConnecting(false);
        });
    };

    //A DIAL NOBODY ASKED FOR: THE ROW IS THE ONE WE WERE JUST ON, AND ITS STORED IDENTITY IS WHAT THE
    //IDENTITY STEPS ARE ANSWERED WITH - THE SAME REPLAY A PICKED ROW GETS. THE TRIES ARE HANDED OUT BY
    //THE SESSION THAT WORKED, SO A SERVER THAT NEVER LET US IN IS NEVER DIALLED BEHIND THE USER'S BACK
    const cancelRetry = () =>
    {
        if (retryRef.current.timer !== null) clearTimeout(retryRef.current.timer);

        retryRef.current = { left: 0, timer: null };

        setRetrying("");
    };

    const armRetry = () =>
    {
        const entry = entryRef.current;

        if (!entry || retryRef.current.left <= 0)
        {
            cancelRetry();

            return false;
        }

        retryRef.current.left -= 1;

        setRetrying(t("login.reconnecting", { attempt: RECONNECT_ATTEMPTS - retryRef.current.left, attempts: RECONNECT_ATTEMPTS }));
        setConnecting(true);

        retryRef.current.timer = window.setTimeout(() =>
        {
            retryRef.current.timer = null;

            dial(entry);
        }, RECONNECT_DELAY);

        return true;
    };

    //THE SESSION GOT THROUGH, SO WHAT GOT IT THROUGH IS WORTH KEEPING: THE ADDRESS, WHOEVER WE TURNED
    //OUT TO BE, THE PASSWORD IF ONE WAS GIVEN AT ALL, AND WHAT THE SERVER CALLS ITSELF. A SERVER TYPED
    //IN AND CONNECTED TO IS IN THE LIST FROM HERE ON - NOTHING ELSE HAS TO BE PRESSED
    const rememberServer = () =>
    {
        const entry = entryRef.current;

        if (!entry) return;

        const saved: StoredServer =
        {
            ...entry,
            username: typedRef.current.username || entry.username,
            password: typedRef.current.password || entry.password,
            name: serverNameRef.current || entry.name,
        };

        entryRef.current = saved;

        setDialing(saved);
        return invoke<StoredServer[]>("save_server", { server: saved }).then(setServers).catch(console.error);
    };

    //AN ANSWER WE ALREADY HAVE GOES BACK DOWN THE PATH THE TYPED ONE WOULD HAVE, AND IS CONSUMED ON THE
    //WAY: A STORED PASSWORD THE SERVER REFUSES IS ASKED FOR NEXT TIME ROUND RATHER THAN SENT AGAIN
    const answerStored = (stored: string) =>
    {
        setConnecting(true);
        setInputValue("");

        invoke("send_input", { input: stored }).catch((error: unknown) =>
        {
            setErrorMsg(String(error));
            setConnecting(false);
        });
    };

    useEffect(() =>
    {
        invoke<ClientConfig>("get_client_config").then(setConfig).catch(console.error);

        //WHOSE THE WINDOW'S FRAME IS. IT IS ASKED ONCE AND NEVER CHANGES, AND UNTIL IT ANSWERS THE PAGE
        //DRAWS NO BAR - WHICH IS THE RIGHT WAY ROUND: A BAR THAT APPEARED AND WENT AGAIN WOULD BE A
        //LAYOUT THAT MOVED UNDER SOMEBODY, AND ON EVERY DESKTOP THE ANSWER IS BACK BEFORE THE MARK FADES
        invoke<WindowChrome>("window_chrome").then(setChrome).catch(console.error);
        invoke<PictureActions>("picture_actions").then(setActions).catch(console.error);

        //THE LIST IS THE FIRST THING THE WINDOW ASKS FOR, AND IT IS WHAT THE PROGRAM OPENS ON: WHICH
        //SERVER THIS IS GOING TO BE IS THE ONE QUESTION A LIST CANNOT ANSWER BY ITSELF, AND A SESSION
        //THAT STARTED WITHOUT BEING ASKED FOR IS ONE TO BE LEFT AGAIN. AN EMPTY LIST HAS NOTHING TO PICK
        //FROM, SO IT OPENS ON THE FORM THAT ADDS THE FIRST ONE
        //...AND, WHERE THE SETTINGS ROW NAMES ONE, THE SERVER TO OPEN ON. THE TWO ARE ASKED FOR TOGETHER
        //BECAUSE THE ANSWER IS AN id INTO THE LIST AND IS WORTH NOTHING WITHOUT IT; THE BRIDGE ALREADY
        //ANSWERS None FOR A ROW THAT HAS SINCE BEEN FORGOTTEN, SO A MISS HERE IS SIMPLY THE LIST
        //THE PALETTE ON DISK WINS OVER THE BOOT CACHE
        Promise.all([invoke<string | null>("get_theme"), invoke<ReturnType<typeof cachedCustomTheme>>("get_custom_theme")])
            .then(([stored, colors]) =>
            {
                setCustomColors(colors);
                setTheme(stored ?? DEFAULT_THEME);
            }).catch(console.error);

        Promise.all([
            invoke<StoredServer[]>("get_servers"),
            invoke<string | null>("get_auto_connect"),
        ]).then(([list, auto]) =>
        {
            setServers(list);

            if (!list.length) { setAdding(true); return }

            const opening = auto ? list.find((server) => server.id === auto) : undefined;

            if (opening) dial(opening);
        }).catch(console.error);

        const unlisten = listen<BridgeEvent>("why2-event", ({ payload }) =>
        {
            switch (payload.event)
            {
                case "connected":
                {
                    serverNameRef.current = payload.data.server;

                    setServerName(payload.data.server);
                    break;
                }

                //AN ANSWER WE ALREADY HAVE IS NOT A QUESTION: THE SCREEN STAYS ON `Connecting…` AND THE
                //STORED ONE GOES STRAIGHT BACK, RATHER THAN THE PROMPT BEING DRAWN AND ANSWERED A FRAME
                //LATER - WHICH LOOKED LIKE A PASSWORD BOX FLASHING PAST ON EVERY CONNECT
                case "request_username":
                {
                    const { registration, min, max } = payload.data;
                    const stored = credsRef.current.username;

                    setInputValue("");

                    if (stored)
                    {
                        credsRef.current.username = "";
                        typedRef.current.username = stored;

                        setUsername(stored);
                        answerStored(stored);
                        break;
                    }

                    setUiState("username_prompt");
                    setConnecting(false);
                    setHint(registration ? t("login.username_rules", { min, max }) : t("login.registration_disabled"));
                    break;
                }

                case "request_password":
                {
                    const stored = credsRef.current.password;

                    setInputValue("");
                    setRegistering(payload.data.register);

                    if (stored)
                    {
                        credsRef.current.password = "";
                        typedRef.current.password = stored;

                        answerStored(stored);
                        break;
                    }

                    setUiState("password_prompt");
                    setConnecting(false);
                    setHint("");
                    break;
                }

                //A REJECTION ALWAYS ARRIVES JUST BEFORE THE RE-PROMPT, WHICH LEAVES THE ERROR ON SCREEN
                case "username_rejected":
                {
                    typedRef.current.username = "";

                    //A REPLAYED ANSWER THE SERVER REFUSES IS NOT ONE TO REPLAY AGAIN
                    cancelRetry();

                    setErrorMsg(t("login.username_rejected"));
                    setConnecting(false);
                    break;
                }

                case "password_rejected":
                {
                    typedRef.current.password = "";

                    cancelRetry();

                    setErrorMsg(t("login.password_rejected", { min: payload.data.min }));
                    setConnecting(false);
                    break;
                }

                case "authenticated":
                {
                    //THESE ANSWERS ARE WORTH REPLAYING NOW
                    cancelRetry();
                    retryRef.current.left = RECONNECT_ATTEMPTS;

                    setUiState("connected");
                    setConnecting(false);
                    setErrorMsg("");
                    setRole(payload.data.role);
                    refreshCommands();
                    rememberServer();

                    //THE FORM STAYS UP BEHIND A DIAL IT STARTED, SO A SERVER THAT TURNED OUT TO BE
                    //UNREACHABLE COMES BACK WITH WHAT WAS TYPED INTO IT STILL THERE. THIS IS IT WORKING
                    setAdding(false);
                    break;
                }

                //A ROLE WAS SET, ON ANYBODY
                case "role":
                {
                    const { role, rank, username } = payload.data;

                    setUsers((previous) => sortRoster(previous.map((user) =>
                        user.username === username ? { ...user, role, rank } : user), usernameRef.current));

                    setOffline((previous) => previous?.map((user) =>
                        user.username === username ? { ...user, role, rank } : user) ?? null);

                    setProfiles((previous) => previous[username]
                        ? { ...previous, [username]: { ...previous[username], role } }
                        : previous);

                    if (username === usernameRef.current)
                    {
                        setRole(role);
                        refreshCommands();
                        setPopupMessage(t("event.role", { role }));
                    }

                    break;
                }

                case "message":
                {
                    let message = payload.data.message;

                    //ANOTHER CHANNEL'S LINE IS PARKED IN ITS PANE
                    const channel = payload.data.channel ?? currentChannelRef.current;
                    const here = channel === currentChannelRef.current;

                    //A PM IS NOT A LINE OF THE CHANNEL THAT HAPPENED TO BE OPEN WHEN IT LANDED
                    if (message.direct) pushDirect(message.direct, message);
                    else pushTo(channel, entryFor(message));

                    //A PARKED LINE ONLY WHEN IT NAMES US
                    if (message.direct || here || mentions(message.text, usernameRef.current) || answersUs(message)) notifyMessage(message, channel);

                    //A MESSAGE IS THE PROOF THEY STOPPED
                    if (!message.webhook && (message.kind === "user" || message.kind === "private"))
                    {
                        if (!message.direct && here) stoppedTyping(message.username);

                        requestProfiles([message.username]);
                    }

                    break;
                }

                case "open_direct":
                    showDirectRef.current(payload.data.username ? { username: payload.data.username } : null);
                    break;

                case "private_history":
                {
                    const { messages, start, more, older } = payload.data;
                    const node = paneRef.current;
                    if (older && node && !pinnedRef.current && messages.some((message) => message.direct?.username === openDmRef.current))
                    {
                        keepScrollRef.current = { height: node.scrollHeight, top: node.scrollTop };
                    }
                    privatePage.current = { cursor: more ? start : null, pending: false };
                    mergeDirect(messages, true);
                    requestProfiles(messages.map((message) => message.direct!.username));
                    break;
                }

                case "private_unread":
                {
                    const { next, senders } = payload.data;
                    unreadNext.current = next;
                    storedUnread.current = new Map(senders.map(([peer, count, newest]) => [peer, { count, newest }]));
                    readPending.current.clear();
                    setDms((previous) => [...new Set([...previous, ...senders.map(([peer]) => peer)])]);
                    refreshDirectUnread();
                    break;
                }

                case "history":
                {
                    const { messages, start, more, older } = payload.data;
                    const entries = messages.map((message): PaneEntry => ({ ...entryFor(message), replayed: true }));

                    pageRef.current = { cursor: more ? start : null, pending: false };

                    requestProfiles(messages.filter((message) => !message.webhook).map((message) => message.username));

                    if (!older)
                    {
                        push(...entries);
                        break;
                    }

                    //THE LOBBY IS IN FRONT, SO ITS VIEW IS KEPT
                    const node = paneRef.current;

                    if (node && currentChannelRef.current === LOBBY && openDmRef.current === null)
                    {
                        keepScrollRef.current = { height: node.scrollHeight, top: node.scrollTop };
                    }

                    //ABOVE THE OLDEST REPLAYED LINE
                    setPaneByChannel((previous) =>
                    {
                        const pane = previous[LOBBY] ?? [];
                        const at = pane.findIndex((entry) => entry.entry === "message" && entry.replayed);

                        if (at < 0) return previous;

                        return { ...previous, [LOBBY]: [...pane.slice(0, at), ...entries, ...pane.slice(at)] };
                    });

                    break;
                }

                //GONE FROM WHICHEVER PANE HOLDS IT
                case "deleted":
                {
                    const { message_id } = payload.data;
                    for (const ids of liveUnread.current.values())
                    {
                        if (ids.delete(message_id)) refreshDirectUnread();
                    }

                    if (editRef.current?.message_id === message_id) stopEditing();

                    //A ROW ABOVE THE VIEW TAKES ITS HEIGHT WITH IT
                    const node = paneRef.current;
                    const row = node?.querySelector(`[data-message-id="${message_id}"]`);

                    if (node && row && row.getBoundingClientRect().bottom <= node.getBoundingClientRect().top)
                    {
                        keepScrollRef.current = { height: node.scrollHeight, top: node.scrollTop };
                    }

                    setPaneByChannel((previous) =>
                    {
                        for (const channel of Object.keys(previous))
                        {
                            const pane = previous[channel];
                            const kept = pane.filter((entry) => entry.entry !== "message" || entry.message.message_id !== message_id);

                            if (kept.length !== pane.length) return { ...previous, [channel]: kept };
                        }

                        return previous;
                    });
                    break;
                }

                //A MESSAGE'S HEARTS, WHEREVER IT IS
                case "hearts":
                {
                    const { message_id, hearts } = payload.data;

                    setPaneByChannel((previous) => patchMessage(previous, message_id, (message) => ({ ...message, hearts })));
                    break;
                }

                //A MESSAGE REWORDED, WHEREVER IT IS
                case "edited":
                {
                    const { message_id, text } = payload.data;

                    setPaneByChannel((previous) => patchMessage(previous, message_id, (message) => ({ ...message, text, edited: true })));
                    break;
                }

                //A MESSAGE PINNED OR UNPINNED, WHEREVER IT IS
                case "pinned":
                {
                    const { message_id, pinned } = payload.data;

                    setPaneByChannel((previous) => patchMessage(previous, message_id, (message) => ({ ...message, pinned })));
                    break;
                }

                //  /pins - THE PINNED MESSAGES, IN A WINDOW OF THEIR OWN
                case "pins":
                {
                    setFiles(null);
                    setPins(payload.data.messages);
                    break;
                }

                //  /hearts - WHO HEARTED A LOADED MESSAGE
                case "list_hearts":
                {
                    const { message_id } = payload.data;

                    const panes = panesRef.current;
                    const peer = openDmRef.current;
                    const message = peer ? findMessage(panes[directPane(peer)] ?? [], message_id)
                        : findMessage(panes[currentChannelRef.current] ?? [], message_id) ?? findMessage(panes[LOBBY] ?? [], message_id);

                    if (!message) push(entryFor(localLine("error", t("hearts.not_loaded", { message_id: formatMessageId(message_id) }))));
                    else if (message.hearts.length === 0) push(entryFor(localLine("notice", t("hearts.none", { message_id: formatMessageId(message_id) }))));
                    else push({
                        entry: "block",
                        title: t("hearts.title", { message_id, count: message.hearts.length }).replace(/[:：]$/, ""),
                        rows: message.hearts.map((name) => ({ depth: 0, id: null, text: name, note: null, color: null, device: null, accent: name === usernameRef.current })),
                    });
                    break;
                }

                case "typing":
                {
                    const { username, ttl } = payload.data;

                    setTypingUsers((previous) => ({ ...previous, [username]: Date.now() + ttl }));
                    break;
                }

                //A PROFILE FILLS THE STORE, AND OPENS WHERE SOMEBODY TYPED /profile
                case "profile":
                {
                    const { profile, own, open, saved } = payload.data;

                    if (profile.avatar) avatarHashRef.current.add(profile.avatar);

                    askedRef.current.add(profile.username);
                    setProfiles((previous) => ({ ...previous, [profile.username]: profile }));

                    if (own && saved) setUploadingAvatar(false);

                    if (open && own) setEditing(true);
                    else if (open) setCard({ username: profile.username, anchor: null });

                    break;
                }

                case "profiles_disabled":
                {
                    setProfilesOff(true);
                    break;
                }

                case "transfer":
                {
                    const transfer: TransferInfo = { ...payload.data.transfer, done: 0, outcome: null };

                    setTransfers((previous) => ({ ...previous, [transfer.uid]: transfer }));
                    const entry: PaneEntry = { entry: "transfer", uid: transfer.uid };
                    if (transfer.upload && transfer.image && !transfer.avatar && !transfer.icon)
                    {
                        attachmentTransfers.current.add(transfer.uid);
                        const peer = openDmRef.current;
                        if (peer !== null)
                        {
                            const key = directPane(peer);
                            setPaneByChannel((previous) => ({ ...previous, [key]: [...(previous[key] ?? []), entry] }));
                            break;
                        }
                    }
                    push(entry);
                    break;
                }

                case "transfer_progress":
                {
                    const { uid, done } = payload.data;

                    setTransfers((previous) => (previous[uid]
                        ? { ...previous, [uid]: { ...previous[uid], done } }
                        : previous));
                    break;
                }

                case "transfer_done":
                {
                    const { uid, ok } = payload.data;
                    if (attachmentTransfers.current.delete(uid) && ok)
                    {
                        // The attachment message takes over from the completed transfer.
                        setPaneByChannel((previous) =>
                        {
                            for (const [key, pane] of Object.entries(previous))
                            {
                                const kept = pane.filter((entry) => entry.entry !== "transfer" || entry.uid !== uid);
                                if (kept.length !== pane.length) return { ...previous, [key]: kept };
                            }
                            return previous;
                        });
                        setTransfers((previous) =>
                        {
                            const next = { ...previous };
                            delete next[uid];
                            return next;
                        });
                        break;
                    }

                    setTransfers((previous) =>
                    {
                        const transfer = previous[uid];

                        if (!transfer) return previous;

                        return { ...previous, [uid]: { ...transfer, done: ok ? transfer.total : transfer.done, outcome: ok } };
                    });

                    if (!ok)
                    {
                        setUploadingAvatar(false);
                        setUploadingIcon(false);
                    }
                    break;
                }

                //THE ANSWER TO A CAPTION SOMEBODY ASKED TO SEE - OR THE LACK OF ONE, WHICH THE CAPTION THEN
                //SAYS. IT FILLS THE OLDEST LINE STILL WAITING FOR THAT PICTURE, THE WAY THE TUI DOES: THE
                //SAME PICTURE CAN BE IN THE PANE TWICE, AND THE SECOND ONE IS ANSWERED BY ITS OWN PACKET
                case "image_data":
                {
                    const { hash, image } = payload.data;

                    const front = openDmRef.current ? directPane(openDmRef.current) : currentChannelRef.current;

                    setPaneByChannel((previous) => deliverPicture(previous, hash, image, front));

                    //A PROFILE'S PICTURE
                    const source = image?.source;

                    if (source && avatarHashRef.current.has(hash)) setAvatars((previous) => ({ ...previous, [hash]: source }));
                    break;
                }

                //A CLIP'S BARS, OR GONE
                case "voice_waveform":
                {
                    const { hash, waveform } = payload.data;

                    setWaveforms((previous) => ({ ...previous, [hash]: waveform ?? "gone" }));
                    break;
                }

                case "playback":
                {
                    const { hash, ms, loading } = payload.data;

                    setPlayback(hash, ms, loading);
                    break;
                }

                case "recording":
                {
                    setRecording(payload.data.ms);
                    break;
                }

                //  /play ID - THE PANE KNOWS WHICH CLIP IT IS
                case "stop_media":
                    window.dispatchEvent(new Event("why2-stop-media"));
                    break;

                case "play_voice":
                {
                    const { message_id } = payload.data;

                    const panes = panesRef.current;
                    const peer = openDmRef.current;
                    const message = peer ? findMessage(panes[directPane(peer)] ?? [], message_id)
                        : findMessage(panes[currentChannelRef.current] ?? [], message_id) ?? findMessage(panes[LOBBY] ?? [], message_id);

                    if (!message) push(entryFor(localLine("error", t("voice_message.not_loaded", { message_id: formatMessageId(message_id) }))));
                    else if (message.image && isMedia(message.image.filename)) {
                        jumpToMessage(message_id);
                        requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("why2-play-media", { detail: message_id })));
                    }
                    else if (!message.voice) push(entryFor(localLine("error", t("voice_message.not_voice", { message_id: formatMessageId(message_id) }))));
                    else playVoice(message.voice.hash);
                    break;
                }

                case "block":
                {
                    push({ entry: "block", title: payload.data.title, rows: payload.data.rows });
                    break;
                }

                //WHAT IS ON THE SERVER IS NOT SOMETHING THAT WAS SAID - IT IS A DRAWER, AND IT OPENS AS ONE
                case "files":
                {
                    setPins(null);
                    setFiles(payload.data.owners);
                    setFilter("");
                    break;
                }

                //THE DEVICES COME ALONG WITH THE ROWS, ENUMERATED ONCE THE WAY THE TUI ENUMERATES THEM WHEN
                ///settings IS TYPED - THE PICKER AND THE DEVICE ROWS BOTH READ THAT ONE LIST
                //A FORM, SINCE A PASSWORD IS NOT TYPED INTO THE COMPOSER
                case "open_account":
                {
                    setFiles(null);
                    setPins(null);
                    const { action } = payload.data;
                    if (action === "rename")
                    {
                        setCard(null);
                        setDrawer(null);
                        setEditing(true);
                        invoke("request_profiles", { usernames: [usernameRef.current], first: true }).catch(console.error);
                    }
                    else setAccount({ action, busy: false, error: "", round: 0 });
                    break;
                }

                case "passwd":
                {
                    const pending = passwordPending.current;
                    passwordPending.current = null;
                    if (!pending) break;
                    if (!payload.data.ok)
                    {
                        pending.reject(new Error(t("event.password_refused")));
                        break;
                    }

                    typedRef.current.password = pending.password;
                    const entry = entryRef.current;
                    if (entry?.password)
                    {
                        entryRef.current = { ...entry, password: pending.password };
                        invoke<StoredServer[]>("save_server", { server: entryRef.current }).then(setServers).catch(console.error);
                    }

                    pending.resolve();
                    break;
                }

                case "account_rename_result":
                {
                    const { username: name } = payload.data;
                    const pending = renamePending.current;
                    renamePending.current = null;
                    if (name === null)
                    {
                        const error = t("event.account_rename_refused");
                        if (pending) pending.reject(new Error(error));
                        else setPopupMessage(error);
                        break;
                    }

                    renameUser(usernameRef.current, name);
                    usernameRef.current = name;
                    setUsername(name);
                    setUsers((roster) => sortRoster(roster, name));
                    typedRef.current.username = name;
                    const saved = rememberServer();
                    if (pending)
                    {
                        const session = chatSession.current;
                        void Promise.resolve(saved).then(() =>
                        {
                            if (chatSession.current === session) pending.resolve();
                            else pending.reject(new Error(t("acct.send_failed")));
                        });
                    }
                    break;
                }

                case "user_renamed":
                {
                    const { previous, username: name } = payload.data;
                    if (previous !== usernameRef.current) renameUser(previous, name);
                    break;
                }

                case "account_deleted":
                {
                    if (!payload.data.ok)
                    {
                        refuseAccount(t("event.wrong_password"));
                        break;
                    }

                    //A STORED PASSWORD WOULD REGISTER THE NAME AGAIN
                    const entry = entryRef.current;

                    if (entry?.password)
                    {
                        entryRef.current = { ...entry, password: null };

                        invoke<StoredServer[]>("save_server", { server: entryRef.current }).then(setServers).catch(console.error);
                    }

                    setAccount(null);
                    break;
                }

                case "open_settings":
                {
                    //TWO WINDOWS OVER THE SAME CHAT IS ONE TOO MANY - THE ONE BEING OPENED WINS
                    setFiles(null);
                    setPins(null);

                    Promise.all([
                        invoke<ClientSetting[]>("get_client_settings"),
                        invoke<AudioDevices>("get_audio_devices"),
                    ]).then(([list, devices]) =>
                    {
                        const rows = clientRows(list);

                        setSettings({
                            rows,
                            selected: landRow(rows, 0, 1),
                            server: false,
                            edit: null,
                            saving: false,
                            confirm: false,
                            devices,
                            picker: null,
                        });
                    }).catch((error: unknown) => setPopupMessage(String(error)));

                    break;
                }

                //client.toml MOVED UNDER THE BOX - THE VOICE CLIENT POINTED A DEVICE KEY BACK AT WHAT IS
                //ACTUALLY PLAYING. THE SELECTION STAYS WHERE THE USER LEFT IT
                case "client_settings":
                {
                    const rows = clientRows(payload.data.settings);

                    setSettings((previous) => (previous && !previous.server
                        ? { ...previous, rows, selected: landRow(rows, previous.selected, 1), edit: null, picker: null }
                        : previous));

                    break;
                }

                case "screen":
                {
                    setScreen(payload.data.screen);
                    break;
                }

                //THE ANSWER OPENS THE WINDOW IT BELONGS IN, THE WAY /files OPENS ITS OWN. NOBODY ASKS
                //THIS QUESTION BUT THE WINDOW AND THE USER, SO THERE IS NO OTHER PLACE FOR IT TO LAND
                case "screens":
                {
                    setSharers(payload.data.users);
                    setScreensOpen(true);

                    break;
                }

                //A SCREEN ARRIVING IS WORTH LOOKING AT, SO THE COLUMN TURNS TO IT - AND GOES BACK TO WHAT
                //WAS BEING SAID WHEN THERE IS NOTHING LEFT TO WATCH
                case "watching":
                {
                    setWatching(payload.data.username);
                    setViewerError("");
                    setScreenMuted(false);
                    setView(payload.data.username ? "screen" : "chat");
                    break;
                }

                case "screen_muted":
                {
                    setScreenMuted(payload.data.muted);
                    break;
                }

                case "voice":
                {
                    setVoice(payload.data.voice);
                    break;
                }

                //EITHER THE COPY THE BOX ASKED FOR, OR THE ONE THE SERVER JUST STORED. THE ANSWER TO A SAVE
                //IS THE CONFIG AS IT ACTUALLY STANDS, SO A ROW IT REFUSED SNAPS BACK INSTEAD OF SITTING
                //THERE LOOKING APPLIED - AND THE SELECTION STAYS WHERE THE USER LEFT IT
                case "server_settings":
                {
                    const rows = serverRows(payload.data.settings);

                    if (payload.data.saved)
                    {
                        setSettings((previous) => (previous && previous.server
                            ? { ...previous, rows, selected: landRow(rows, previous.selected, 1), edit: null, saving: false, confirm: false }
                            : previous));

                        break;
                    }

                    setSettings({
                        rows,
                        selected: landRow(rows, 0, 1),
                        server: true,
                        edit: null,
                        saving: false,
                        confirm: false,

                        //THE SERVER'S ROWS HAVE NO AUDIO IN THEM - server.toml IS NOT WHERE OUR DEVICES LIVE
                        devices: NO_DEVICES,
                        picker: null,
                    });
                    break;
                }

                case "popup":
                {
                    setPopupMessage(payload.data.text);
                    setUploadingIcon(false);
                    break;
                }

                //THE SERVER'S PICTURE, KEPT ON ITS ROW FOR THE LIST
                case "server_icon":
                {
                    const { hash } = payload.data;
                    const entry = entryRef.current;

                    iconHashRef.current = hash;
                    setServerIcon(hash);
                    setUploadingIcon(false);

                    if (entry && entry.icon !== hash)
                    {
                        entryRef.current = { ...entry, icon: hash };

                        setDialing(entryRef.current);
                        invoke<StoredServer[]>("save_server", { server: entryRef.current }).then(setServers).catch(console.error);
                    }

                    break;
                }

                //SENT RIGHT AFTER THE LOGIN
                case "own_colors":
                {
                    setOwnColors({ name: payload.data.username_color, message: payload.data.message_color });
                    break;
                }

                //THE SERVER'S PICTURE, RESAMPLED BY THE BRIDGE
                case "server_icon_image":
                {
                    const { hash, sources } = payload.data;

                    if (iconHashRef.current === hash) setIcons((previous) => ({ ...previous, [hash]: sources }));
                    break;
                }

                //THE WHOLE WINDOW IN ANOTHER LANGUAGE
                case "locale":
                {
                    setLocale(payload.data.locale);
                    setLanguageCode(payload.data.locale.code);

                    if (connectedRef.current) refreshCommands();
                    break;
                }

                case "tofu_prompt":
                {
                    setTofu(payload.data);
                    setTofuTyped("");
                    setConnecting(false);
                    break;
                }

                //A CHANNEL EXISTS EXACTLY AS LONG AS SOMEBODY SITS IN IT, AND THE ROSTER IS WHERE THAT IS
                //SAID - THE JOINS AND THE LEAVES MOVE THE ROWS AND NOT THE CHANNEL LIST, SINCE EVERYBODY
                //ARRIVES IN THE LOBBY AND THE TWO CHANNEL EVENTS SAY THE REST (tui/event.rs)
                case "users":
                {
                    const roster = payload.data.users;

                    setUsers(sortRoster(roster, usernameRef.current));
                    setOffline(payload.data.offline && sortOffline(payload.data.offline));

                    requestProfiles([...roster, ...(payload.data.offline ?? [])].map((user) => user.username));
                    setActiveChannels(Array.from(new Set([LOBBY, ...roster.map((user) => user.channel ?? LOBBY)])));
                    break;
                }

                //THE JOIN NAMES THE USER WHOLE, SO THE ROSTER ADDS THE ROW ITSELF RATHER THAN ASKING FOR
                //THE WHOLE LIST AGAIN - AND SOMEBODY WHO IS HERE IS NOT OFFLINE ANY MORE
                case "user_joined":
                {
                    const joined = payload.data.user;
                    bannedUsers.current.delete(joined.username);

                    setUsers((previous) => previous.some((user) => user.id === joined.id)
                        ? previous
                        : sortRoster([...previous, joined], usernameRef.current));

                    setOffline((previous) => previous?.filter((user) => user.username !== joined.username) ?? null);

                    requestProfiles([joined.username]);
                    break;
                }

                //AND THE OTHER WAY ROUND: THE SERVER HAS NO GUESTS, SO SOMEBODY WHO LEFT IS A REGISTERED
                //USER UNLESS THEIR ACCOUNT WENT WITH THEM - THE ROW WE ARE DROPPING IS ALSO WHERE THEIR NAME
                //AND THEIR COLOR COME FROM
                case "user_banned":
                    bannedUsers.current.add(payload.data.username);
                    setOffline((previous) => previous?.filter((user) => user.username !== payload.data.username) ?? null);
                    break;

                case "user_left":
                {
                    const { id, registered } = payload.data;
                    const gone = usersRef.current.find((user) => user.id === id);

                    setUsers((previous) => previous.filter((user) => user.id !== id));

                    if (gone)
                    {
                        stoppedTyping(gone.username);

                        if (registered && !bannedUsers.current.has(gone.username)) setOffline((listed) =>
                        {
                            if (!listed || listed.some((user) => user.username === gone.username)) return listed;

                            return sortOffline([...listed, { id: gone.id, username: gone.username,
                                username_color: gone.username_color, role: gone.role, rank: gone.rank }]);
                        });
                    }

                    break;
                }

                case "channel_changed":
                {
                    setCurrentChannel(payload.data.channel ?? LOBBY);
                    setTypingUsers({});

                    // Switching channels also clears the previous conversation's reply target.
                    if (openDmRef.current) showDirectRef.current(null);

                    pinnedRef.current = true;
                    setUnread(0);
                    break;
                }

                case "channel_created":
                {
                    const { name } = payload.data;
                    setActiveChannels((previous) => (previous.includes(name) ? previous : [...previous, name]));
                    break;
                }

                case "channel_destroyed":
                {
                    const { name } = payload.data;

                    setActiveChannels((previous) => previous.filter((channel) => channel !== name));

                    setPaneByChannel((previous) =>
                    {
                        if (!(name in previous) || name === currentChannelRef.current) return previous;

                        const next = { ...previous };
                        delete next[name];

                        return next;
                    });
                    break;
                }

                //THE SOCKET IS GONE, BUT THE APP IS NOT: THE CONNECT BOX COMES BACK SO ANOTHER SERVER
                //(OR THE SAME ONE AGAIN) IS ONE ENTER AWAY
                case "disconnected":
                {
                    const reason = payload.data.reason ?? "";

                    resetSession(reason);

                    //A SERVER PICKED WHILE ANOTHER ONE WAS STILL UP IS DIALLED HERE RATHER THAN THERE:
                    //THE OLD SESSION IS ASKED TO LEAVE FIRST (/exit), AND THIS IS IT GONE
                    const next = switchRef.current;
                    switchRef.current = null;

                    if (next)
                    {
                        cancelRetry();
                        dial(next);
                        break;
                    }

                    //A DROP WITH NOTHING TO EXPLAIN IT IS ONE THE USER ASKED FOR, AND A SERVER THAT CLOSED
                    //THE SOCKET ITSELF HAS ANSWERED - ONLY A LINE THAT WENT DOWN BY ITSELF IS DIALLED BACK
                    if (reason && !payload.data.said) armRetry(); else cancelRetry();
                    break;
                }
            }
        });

        return () => { unlisten.then((stop) => stop()); };
    }, []);

    //THE TWO COLUMNS AND THE SHEET UNDER THEM, WHICH ARE THE THREE THINGS A DRAG MOVES. WHAT IS WRITTEN
    //IS THE translate PROPERTY AND NOT transform: THAT IS THE ONE TAILWIND'S OWN -translate-x-full SETS,
    //AND THE TWO COMPOSE RATHER THAN REPLACE EACH OTHER - A transform ON A SHUT DRAWER MOVES IT RELATIVE
    //TO THE 100% THE CLASS HAS ALREADY TAKEN IT OFF BY, WHICH IS A DRAG NOBODY CAN SEE. THEY ARE WRITTEN
    //TO DIRECTLY AND NOT DRAWN FROM STATE: A FINGER PUTS OUT SIXTY POSITIONS A SECOND, AND RE-RENDERING
    //THE WHOLE WINDOW FOR EACH OF THEM WOULD MAKE THE ONE THING THAT HAS TO FEEL SMOOTH THE ONE THAT DOES
    //NOT. REACT OWNS WHERE A DRAWER *IS* (THE CLASSES), AND THE DRAG BORROWS IT FOR THE LENGTH OF ITSELF
    const leftPanel = useRef<HTMLElement | null>(null);
    const rightPanel = useRef<HTMLElement | null>(null);
    const scrimEl = useRef<HTMLDivElement | null>(null);

    //WHERE A DRAG STARTED AND WHAT IT TURNED OUT TO BE ABOUT, WHILE ONE IS RUNNING. THE DRAWERS FOLLOW THE
    //FINGER THE WAY EVERY PHONE CHAT PROGRAM MOVES THEM - AND A DRAG THAT IS MOSTLY VERTICAL IS SOMEBODY
    //READING THE PANE, WHICH IS WHY IT TAKES BOTH A DISTANCE AND A DIRECTION BEFORE IT MEANS ANYTHING
    const swipeRef = useRef<
    {
        x: number;
        y: number;
        side: "left" | "right" | null;
        from: number;
        width: number;
        scroller: HTMLElement | null;
    } | null>(null);

    //THE INLINE POSITION IS GIVEN BACK TO THE CLASSES ONCE THE LAST STRETCH HAS PLAYED OUT, AND A DRAG
    //THAT STARTS BEFORE THEN TAKES THE HAND-BACK WITH IT
    const settleRef = useRef<number | null>(null);

    const panelOf = (side: "left" | "right") => (side === "left" ? leftPanel.current : rightPanel.current);

    //open IS 0 SHUT AND 1 OPEN, AND EVERYTHING BETWEEN IS WHERE THE FINGER IS. THE SHUT DRAWER HAS TO BE
    //MADE VISIBLE BY HAND, SINCE .drawer-shut TAKES IT OUT OF REACH OF A TAP AND OF THE TAB KEY
    const dragTo = (side: "left" | "right", open: number) =>
    {
        const panel = panelOf(side);

        if (panel)
        {
            panel.style.transition = "none";
            panel.style.visibility = "visible";
            panel.style.translate = `${side === "left" ? (open - 1) * 100 : (1 - open) * 100}%`;
        }

        if (scrimEl.current)
        {
            scrimEl.current.style.transition = "none";
            scrimEl.current.style.opacity = String(open);
        }
    };

    //THE FINGER IS OFF: THE REST OF THE WAY IS ANIMATED RATHER THAN DRAGGED, AND THE INLINE POSITION IS
    //DROPPED ONLY ONCE IT HAS ARRIVED - CLEARING IT WHILE THE DRAWER IS STILL MOVING IS A JUMP
    const settle = (side: "left" | "right", open: boolean) =>
    {
        const panel = panelOf(side);

        if (panel)
        {
            panel.style.transition = "";
            panel.style.translate = open ? "0%" : (side === "left" ? "-100%" : "100%");
        }

        if (scrimEl.current)
        {
            scrimEl.current.style.transition = "";
            scrimEl.current.style.opacity = open ? "1" : "0";
        }

        if (settleRef.current !== null) window.clearTimeout(settleRef.current);

        settleRef.current = window.setTimeout(() =>
        {
            settleRef.current = null;

            if (panel)
            {
                panel.style.translate = "";
                panel.style.visibility = "";
                panel.style.transition = "";
            }

            if (scrimEl.current)
            {
                scrimEl.current.style.opacity = "";
                scrimEl.current.style.transition = "";
            }
        }, DRAWER_MS + 20);

        setDrawer(open ? side : null);
    };

    const onSwipeStart = (event: React.TouchEvent) =>
    {
        const touch = event.touches[0];

        //A WINDOW IN FRONT OF THE CONVERSATION IS WHAT THE DRAG BELONGS TO, NOT THE COLUMNS BEHIND IT
        swipeRef.current = narrow && event.touches.length === 1 && touch && connected
            && !theater && !lightbox && !settingsOpen && !filesOpen && !screensOpen && !addOpen && !account && !tofu && !card && !editing
            ? {
                x: touch.clientX,
                y: touch.clientY,
                side: null,
                from: 0,
                width: 1,

                //AND A BOX THAT SCROLLS SIDEWAYS IS WHAT A DRAG ACROSS IT BELONGS TO, NOT THE DRAWERS
                scroller: scrollerAt(event.target, event.currentTarget),
            }
            : null;
    };

    const onSwipeMove = (event: React.TouchEvent) =>
    {
        const start = swipeRef.current;

        if (!start) return;

        const touch = event.touches[0];

        if (!touch) return;

        const across = touch.clientX - start.x;
        const along = touch.clientY - start.y;

        //WHAT THE DRAG IS ABOUT IS DECIDED ONCE AND THEN KEPT: A FINGER THAT HAS BARELY MOVED IS NEITHER
        //DIRECTION YET, AND ONE THAT WENT MOSTLY DOWN IS THE PANE'S RATHER THAN THE DRAWER'S
        if (!start.side)
        {
            if (Math.abs(across) < SWIPE_SLOP && Math.abs(along) < SWIPE_SLOP) return;

            if (Math.abs(across) < Math.abs(along) * SWIPE_SLOPE)
            {
                swipeRef.current = null;

                return;
            }

            //SIDEWAYS, AND OVER SOMETHING THAT STILL HAS SIDEWAYS TO GIVE: THE FORMULA OR THE CODE BLOCK
            //IS BEING READ TO ITS END, AND THE DRAWER IS NOT PART OF THAT
            if (start.scroller && canScroll(start.scroller, across))
            {
                swipeRef.current = null;

                return;
            }

            //A DRAWER THAT IS ALREADY OPEN IS THE ONE BEING MOVED, WHICHEVER WAY THE FINGER WENT -
            //OTHERWISE THE DIRECTION PICKS ONE: RIGHT PULLS THE LEFT COLUMN IN, LEFT THE RIGHT ONE
            start.side = drawer ?? (across > 0 ? "left" : "right");
            start.from = drawer === start.side ? 1 : 0;

            //HOW FAR THE COLUMN HAS TO TRAVEL IS THE COLUMN'S OWN WIDTH, AND IT IS A PROPORTION OF THE
            //SCREEN - SO IT IS MEASURED RATHER THAN WRITTEN DOWN HERE A SECOND TIME
            start.width = panelOf(start.side)?.offsetWidth || window.innerWidth;

            //A HAND-BACK STILL PENDING FROM THE LAST DRAG WOULD WIPE THIS ONE HALFWAY THROUGH
            if (settleRef.current !== null)
            {
                window.clearTimeout(settleRef.current);
                settleRef.current = null;
            }
        }

        const travel = start.side === "left" ? across : -across;

        dragTo(start.side, Math.min(1, Math.max(0, start.from + travel / start.width)));
    };

    const onSwipeEnd = (event: React.TouchEvent) =>
    {
        const start = swipeRef.current;
        swipeRef.current = null;

        if (!start || !start.side) return;

        const touch = event.changedTouches[0];
        const across = touch ? touch.clientX - start.x : 0;
        const travel = start.side === "left" ? across : -across;

        //A DRAG THAT WENT FAR ENOUGH MEANS THE DIRECTION IT WENT IN; ONE THAT DID NOT GOES BACK WHERE IT
        //CAME FROM, WHICH IS ALSO WHAT A CANCELLED TOUCH IS
        settle(start.side, Math.abs(travel) >= SWIPE ? travel > 0 : start.from === 1);
    };

    const onSwipeCancel = () =>
    {
        const start = swipeRef.current;
        swipeRef.current = null;

        if (start?.side) settle(start.side, start.from === 1);
    };

    const send = (input: string) =>
    {
        const peer = openDmRef.current;
        const reply = input.trim().match(/^\/(?:reply|respond)\s+#?(p\d+)\s/i);
        if (reply && (!peer || !(panesRef.current[directPane(peer)] ?? []).some((entry) =>
            entry.entry === "message" && entry.message.message_id !== null && formatMessageId(entry.message.message_id) === reply[1])))
        {
            setPopupMessage(t("pm.reply_context"));
            return;
        }
        invoke("send_input", { input, peer }).catch((error: unknown) => setPopupMessage(String(error)));
    };

    // Authors may delete their PMs. Moderation applies to lobby messages.
    const deletable = (message: ChatMessage | null) => message !== null && message.message_id !== null
        && (message.direct ? message.direct.username === openDm && message.direct.outgoing
            : message.kind === "user" && openDm === null && currentChannel === LOBBY
                && ((!message.webhook && message.username === username) || role !== "user"));

    const deleteMessage = (message_id: number) => send(`/delete ${formatMessageId(message_id)}`);

    //A PINNED LINE IS A STORED LOBBY LINE WHATEVER PANE IS BEHIND ITS WINDOW
    const storedDeletable = (message: ChatMessage) => message.message_id !== null
        && ((!message.webhook && message.username === username) || role !== "user");

    // Reactions and replies use the current conversation or stored lobby.
    const reactable = (message: ChatMessage | null) => message !== null && message.message_id !== null
        && (message.direct ? message.direct.username === openDm : message.kind === "user" && openDm === null && currentChannel === LOBBY);

    const heartMessage = (message_id: number) => send(`/heart ${formatMessageId(message_id)}`);

    const replyMessage = (message: ChatMessage) =>
    {
        stopEditing();
        setReplyTo(message);

        if (!narrow) chatInputRef.current?.focus();
    };

    //A PIN IS MODERATION'S AND LANDS ON A STORED LOBBY LINE LIKE THE REST OF THEM
    const pinnable = (message: ChatMessage | null) => hasPin && !message?.direct && reactable(message);

    const pinMessage = (message: ChatMessage) =>
    {
        if (message.message_id !== null) send(`/pin ${message.message_id}`);
    };

    //ONLY OUR OWN TEXT CAN BE REWORDED
    const editable = (message: ChatMessage | null) => reactable(message) && !message!.image && !message!.voice && message!.username === username;

    //THE LINE GOES INTO THE COMPOSER
    const editMessage = (message: ChatMessage) =>
    {
        if (!editTarget) draftRef.current = chatInput;

        setReplyTo(null);
        setEditTarget(message);
        setChatInput(message.text);
        setDismissed(true);

        if (!narrow) chatInputRef.current?.focus();
    };

    //AND THE DRAFT COMES BACK
    const stopEditing = () =>
    {
        if (!editRef.current) return;

        setEditTarget(null);
        setChatInput(draftRef.current);
        draftRef.current = "";
    };

    //THE LINE A REPLY POINTS AT, SCROLLED TO
    const jumpToMessage = (message_id: number) =>
    {
        const row = paneRef.current?.querySelector(`[data-message-id="${message_id}"]`);

        if (!row) return setPopupMessage(t("hearts.not_loaded", { message_id: formatMessageId(message_id) }));

        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.remove("flash");
        void (row as HTMLElement).offsetWidth;
        row.classList.add("flash");
    };

    //TWO TAPS ON A LINE HEART IT
    const tapLine = (event: React.MouseEvent, message: ChatMessage) =>
    {
        if (!touchPointer || lineHold.held() || message.message_id === null) return;
        if ((event.target as HTMLElement).closest("button, a, img, .voice-wave")) return;

        const now = performance.now();
        const last = lineTapRef.current;

        lineTapRef.current = { at: now, x: event.clientX, y: event.clientY, id: message.message_id };

        if (!last || last.id !== message.message_id || now - last.at > TAP_AGAIN) return;
        if (Math.hypot(event.clientX - last.x, event.clientY - last.y) > TAP_SLOP) return;

        lineTapRef.current = null;

        heartMessage(message.message_id);
    };

    //ONE TAP ON A PICTURE OPENS IT, TWO HEART IT
    const tapPicture = (event: React.MouseEvent, image: MessageImage, message: ChatMessage) =>
    {
        if (!touchPointer || !reactable(message)) return openLightbox(image, message);

        const id = message.message_id!;
        const now = performance.now();
        const last = pictureTapRef.current;

        if (last && last.id === id && now - last.at <= TAP_AGAIN
            && Math.hypot(event.clientX - last.x, event.clientY - last.y) <= TAP_SLOP)
        {
            window.clearTimeout(last.timer);
            pictureTapRef.current = null;

            return heartMessage(id);
        }

        const timer = window.setTimeout(() =>
        {
            if (pictureTapRef.current?.timer === timer) pictureTapRef.current = null;

            openLightbox(image, message);
        }, TAP_AGAIN);

        pictureTapRef.current = { at: now, x: event.clientX, y: event.clientY, id, timer };
    };

    //WHERE A NOTIFICATION LEADS. THE KEY IS THE ONE notify_message FILED IT UNDER, WHICH IS THE PANE THE
    //LINE LANDED IN - SO TAPPING IT PUTS THAT PANE IN FRONT, WHICH IS THE WHOLE OF WHAT A CHAT
    //NOTIFICATION IS FOR. A CONVERSATION THAT DID NOT SURVIVE (THE SESSION ENDED WITH THE PROCESS, AND
    //NOTHING BUT THIS WINDOW EVER HELD ONE) IS THE APP OPENING WHERE IT WOULD HAVE ANYWAY
    const jumpTo = (key: string) =>
    {
        setDrawer(null);

        if (key.startsWith("dm:"))
        {
            const username = key.slice(3);
            if (username) showDirect({ username });

            return;
        }

        if (!key.startsWith("channel:")) return;

        const channel = key.slice("channel:".length);

        //THE ONE WE ARE STANDING IN IS A WAY BACK OUT OF A CONVERSATION AND NOT A PACKET, EXACTLY AS THE
        //SIDEBAR'S OWN ROWS ARE
        if (channel !== currentChannel) send(channel === LOBBY ? "/channel" : `/channel ${channel}`);

        showDirect(null);
    };

    useEffect(() => { jumpRef.current = jumpTo; });

    //WHERE THE CALL COMES OUT, WHICH IS THE ONE THING ABOUT IT THAT IS NOT A COMMAND: THERE IS NOTHING IN
    //THE PROTOCOL ABOUT WHICH OF A PHONE'S SPEAKERS WE ARE HOLDING TO AN EAR. THE PANEL COMES BACK AS A
    //voice EVENT LIKE EVERY OTHER HALF OF THE CALL, SO NOTHING IS SET HERE
    const setSpeaker = (on: boolean) =>
    {
        invoke("set_voice_speaker", { on }).catch((error: unknown) => setPopupMessage(String(error)));
    };

    //GOING TO A SERVER IS THE SAME THING WHEREVER IT WAS ASKED FOR - A TILE, A ROW OF THE LIST, OR A
    //SERVER JUST TYPED IN. WHILE ONE IS UP IT IS A SWITCH AND NOT A SECOND SESSION: THAT ONE IS LEFT
    //PROPERLY FIRST, AND THE DISCONNECT THAT COMES BACK DIALS THIS ONE
    const goTo = (server: StoredServer) =>
    {
        setDrawer(null);
        cancelRetry();

        if (connected)
        {
            switchRef.current = server;
            send("/exit");

            return;
        }

        dial(server);
    };

    //WHICH OF THE THREE THINGS THE CONNECT SCREEN IS ASKING: THE SERVER'S OWN QUESTION WHILE ONE IS
    //PENDING, OTHERWISE THE FORM THAT ADDS A SERVER (WHICH AN EMPTY LIST HAS NOTHING BUT), OTHERWISE
    //THE LIST ITSELF, WAITING TO BE PICKED FROM
    const mode = uiState === "username_prompt" || uiState === "password_prompt"
        ? "prompt"
        : (adding || servers.length === 0 ? "add" : "idle");

    const handleSubmit = async (event: React.FormEvent) =>
    {
        event.preventDefault();

        //A SERVER IS NOT WRITTEN DOWN UNTIL IT WORKS: A TYPO IS A FAILED CONNECT RATHER THAN A ROW IN
        //THE LIST TO BE FORGOTTEN AGAIN, AND rememberServer PUTS IT IN WHEN THE SERVER LETS US IN
        if (mode === "add")
        {
            const typed = form.address.trim();

            if (!typed) return;

            const wanted = form.username.trim();

            //THE SAME SERVER TYPED IN AGAIN IS THE ROW THAT IS ALREADY THERE RATHER THAN A SECOND ONE
            //BESIDE IT - THE ADDRESS LEFT IN THE FIELD BY A DISCONNECT IS EXACTLY THAT CASE. TWO ROWS
            //FOR ONE ADDRESS ARE TWO ACCOUNTS, WHICH IS WHY THE NAME COUNTS WHEN ONE WAS GIVEN
            const existing = servers.find((server) => server.address === typed
                && (!wanted || server.username === wanted));

            goTo(existing
                ? {
                    ...existing,
                    username: wanted || existing.username,
                    password: form.password || existing.password,
                }
                : {
                    id: newId(),
                    address: typed,
                    username: wanted,
                    password: form.password || null,
                    name: null,
                    icon: null,
                });

            return;
        }

        if (!inputValue) return;

        setErrorMsg("");
        setConnecting(true);

        //WHAT IS TYPED AT AN IDENTITY STEP IS WHAT GETS REMEMBERED, IF IT TURNS OUT TO WORK
        if (uiState === "username_prompt")
        {
            typedRef.current.username = inputValue;
            setUsername(inputValue);
        }

        if (uiState === "password_prompt") typedRef.current.password = inputValue;

        try
        {
            await invoke("send_input", { input: inputValue });
        }
        catch (error: unknown)
        {
            setErrorMsg(String(error));
            setConnecting(false);
        }
    };

    //THE RAIL, THE LIST AND THE TILE MENU ALL COME BACK HERE. A SERVER PICKED WHILE ANOTHER ONE IS UP IS
    //A SWITCH AND NOT A SECOND SESSION: THE ONE IN FRONT IS LEFT PROPERLY FIRST, AND THE DISCONNECT THAT
    //COMES BACK IS WHAT DIALS THE NEXT
    const pickServer = (server: StoredServer) =>
    {
        if (server.id === dialing?.id && (connected || connecting)) return;

        setAdding(false);
        goTo(server);
    };

    //THE FORM IS THE CONNECT SCREEN ITSELF WHILE THERE IS NO SESSION AND A WINDOW OVER THE CHAT WHILE
    //THERE IS ONE. ON A PHONE THE + WAS PRESSED INSIDE THE DRAWER, WHICH HAS DONE ITS JOB
    const openAdd = () =>
    {
        setForm({ address: "", username: "", password: "" });
        setErrorMsg("");
        setAdding(true);
        setDrawer(null);
    };

    //THE SERVER SAID NO: THE FORM STARTS OVER, OR THE PANE SAYS SO
    const openAccountRef = useRef(false);
    useEffect(() => { openAccountRef.current = account !== null; });

    const refuseAccount = (error: string) =>
    {
        if (!openAccountRef.current) { setPopupMessage(error); return; }

        setAccount((box) => box && { ...box, busy: false, error, round: box.round + 1 });
    };

    //SEND A FILLED ACCOUNT FORM
    const submitAccount = (password: string, newPassword: string | null) =>
    {
        if (!account) return;

        setAccount({ ...account, busy: true, error: "" });
        if (account.action === "passwd" && newPassword !== null)
        {
            changePassword(password, newPassword)
                .then(() => setAccount((box) => box?.action === "passwd" ? null : box))
                .catch((error: Error) =>
                    setAccount((box) => box?.action === "passwd" ? { ...box, busy: false, error: error.message, round: box.round + 1 } : box));
            return;
        }

        invoke("account_request", { action: account.action, password, newPassword }).catch((error: unknown) =>
            setAccount((box) => box && { ...box, busy: false, error: String(error) || t("acct.send_failed") }));
    };

    const closeAccount = () =>
    {
        setAccount(null);

        if (!narrow) chatInputRef.current?.focus();
    };

    const closeAdd = () =>
    {
        setAdding(false);

        if (!narrow) chatInputRef.current?.focus();
    };

    //FORGETTING IS FOR GOOD, AND FORGETTING THE ONE WE ARE STANDING IN IS ALSO LEAVING IT - THERE WOULD
    //BE NOTHING LEFT IN THE RAIL SAYING WHERE THIS SESSION IS
    const forgetServer = (id: string) =>
    {
        invoke<StoredServer[]>("remove_server", { id }).then((list) =>
        {
            setServers(list);

            if (!list.length && !connected) setAdding(true);
        }).catch((error: unknown) => setPopupMessage(String(error)));

        if (id !== dialing?.id) return;

        if (connected) send("/exit");

        entryRef.current = null;
        setDialing(null);
    };

    //THE PROMPT IS ANSWERED IN-BAND: THE LISTENING TASK IS PARKED ON IT, AND ON A YES IT PINS THE KEY
    //AND DIALS AGAIN ITSELF - NOTHING HERE HAS TO RECONNECT
    const answerTofu = (accept: boolean) =>
    {
        if (accept && tofu?.mismatch && tofuTyped !== challenge()) return;

        setTofu(null);
        setTofuTyped("");

        invoke("answer_tofu", { accept }).catch((error: unknown) => setErrorMsg(String(error)));

        //REJECTING ENDS THE SESSION, AND THE DISCONNECT THAT FOLLOWS CARRIES THE REASON ITSELF
        if (accept)
        {
            setConnecting(true);
            setErrorMsg("");
        }
    };

    //Pictures are persistent; the general file picker asks which lifetime to use.
    const uploadFile = async (image: boolean, peer: string | null) =>
    {
        const destination: UploadDestination = peer === null ? { kind: "channel" } : { kind: "private", username: peer };
        const session = chatSession.current;
        const selected = await open(image
            ? { multiple: false, filters: [{ name: t("chat.media"), extensions: [...IMAGE_EXTENSIONS, ...MEDIA_EXTENSIONS] }] }
            : { multiple: false });

        if (typeof selected !== "string" || session !== chatSession.current) return;

        if (!image) { setUploadChoice({ path: selected, destination }); return; }
        invoke("upload_file_from_path", { path: selected, persistent: true, destination }).catch((error: unknown) => setPopupMessage(String(error)));
    };

    //A CAPTION THE HISTORY REPLAYED, ASKED TO BE SEEN. THE PICTURES ARE NOT IN THE HISTORY - IT CARRIES
    //THEIR HASHES - SO THIS IS THE ONLY THING THAT EVER PUTS A STORED PICTURE ON THE WIRE. THE PACKET IS
    //SENT OUTSIDE THE UPDATER: AN UPDATER MAY RUN TWICE, AND THE SERVER COUNTS WHAT IT IS ASKED FOR
    //THE PICTURE ON A DARKENED ROOM, AND THE ZOOM PUT BACK: WHAT IS OPENED IS THE WHOLE PICTURE, EVERY
    //TIME, WHICHEVER WAY THE LAST ONE WAS LEFT
    function openLightbox(image: MessageImage, message: ChatMessage | null)
    {
        //BACK IN, IF IT WAS ON ITS WAY OUT
        if (lightbox) fadeLightbox(1);

        setZoom(null);
        setLightboxShut(false);
        setLightbox({ image, message });
    }

    //ONE STEP OF THE FADE
    function paintLightbox(at: number)
    {
        const room = roomRef.current;
        const card = lightboxCardRef.current;
        const root = document.getElementById("root");

        if (room) room.style.opacity = at >= 1 ? "" : String(at);
        if (card) card.style.transform = at >= 1 ? "" : `scale(${0.96 + 0.04 * at})`;
        if (root) root.style.filter = at <= 0 ? "" : `blur(${(LIGHTBOX_BLUR * at).toFixed(2)}px)`;
    }

    //FROM WHERE IT IS TO SHOWN OR GONE
    function fadeLightbox(to: number, done?: () => void)
    {
        const fade = fadeRef.current;

        if (fade.frame !== null) cancelAnimationFrame(fade.frame);

        const from = fade.at;
        const start = performance.now();
        const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        const frame = (now: number) =>
        {
            const k = instant ? 1 : Math.min(1, (now - start) / LIGHTBOX_MS);

            fade.at = from + (to - from) * (1 - (1 - k) ** 3);

            paintLightbox(fade.at);

            if (k < 1)
            {
                fade.frame = requestAnimationFrame(frame);

                return;
            }

            fade.frame = null;

            done?.();
        };

        fade.frame = requestAnimationFrame(frame);
    }

    const closeLightbox = () =>
    {
        //THE HALF-FINISHED GESTURE GOES WITH THE PICTURE IT WAS ABOUT: A TAP KEPT ACROSS A CLOSE WOULD
        //PAIR WITH THE FIRST TAP ON WHATEVER IS OPENED NEXT
        tapRef.current = null;

        setZoom(null);
        setLightboxShut(true);

        //GONE ONCE IT HAS FADED
        fadeLightbox(0, () =>
        {
            setLightbox(null);
            setLightboxShut(false);
        });
    };

    //FADES IN WHEN IT OPENS
    const lightboxOpen = lightbox !== null;

    useLayoutEffect(() =>
    {
        if (!lightboxOpen) return;

        fadeRef.current.at = 0;

        paintLightbox(0);
        fadeLightbox(1);

        //NO BLUR OUTLIVES IT
        return () =>
        {
            const root = document.getElementById("root");

            if (root) root.style.filter = "";
        };
    }, [lightboxOpen]);

    //A LINE ONTO THE CLIPBOARD, THROUGH A COMMAND OF OURS RATHER THAN THE CLIPBOARD PLUGIN'S OWN IPC -
    //THE SAME PATH THE PICTURE ALREADY TAKES, AND THE ONE THAT NEEDS NOTHING SPELLED OUT IN THE ACL.
    //say IS WHAT SAYS SOMETHING WENT WRONG, AND IT IS GIVEN A SENTENCE TO SAY: AN ERROR THAT STRINGIFIES
    //TO NOTHING WOULD LEAVE THE TOAST EMPTY, WHICH LOOKS EXACTLY LIKE A BUTTON THAT DID NOTHING
    const copyMessage = (text: string) =>
    {
        invoke("copy_text", { text })
            .then(() => setPopupMessage(t("chat.copied")))
            .catch((error: unknown) => setPopupMessage(String(error) || t("chat.copy_failed")));
    };

    //THE PICTURE PUT SOMEWHERE ELSE. THE BYTES ARE THE ONES THE WINDOW WAS SENT - THE data: URL GOES BACK
    //DOWN AND IS UNWRAPPED THERE, RATHER THAN BEING KEPT A SECOND TIME ON THAT SIDE FOR THE ONE PRESS IN
    //A THOUSAND THAT ASKS FOR IT
    const copyPicture = (image: MessageImage) =>
    {
        if (!image.source) return;

        invoke("copy_image", { source: image.source })
            .then(() => setPopupMessage(t("chat.image_copied")))
            .catch((error: unknown) => setPopupMessage(String(error)));
    };

    //AND ONTO THE DISK. A DESKTOP IS ASKED WHERE AND A PHONE HAS NOWHERE TO ASK ABOUT, SO THERE THE
    //PICTURE GOES STRAIGHT TO THE GALLERY - WHICH IS THE ONE PLACE A PHONE KEEPS PICTURES, AND WHAT COMES
    //BACK EITHER WAY IS WHERE IT LANDED
    const savePicture = async (image: MessageImage) =>
    {
        if (!image.source) return;

        const filename = pictureName(image);

        let path: string | null = null;

        if (actions.ask)
        {
            const extension = filename.slice(filename.lastIndexOf(".") + 1);

            path = await save({ defaultPath: filename, filters: [{ name: t("files.kind.image"), extensions: [extension] }] })
                .catch(() => null);

            //THE DIALOG WAS DISMISSED, WHICH IS AN ANSWER AND NOT A FAILURE
            if (!path) return;
        }

        //WHAT IS SAID AFTERWARDS IS WHATEVER THE USER DOES NOT ALREADY KNOW. A DIALOG WAS ANSWERED WITH A
        //PATH, SO THE PATH IS NEWS AND THE LINE NAMES IT; A PHONE WAS NEVER ASKED - THE PICTURE GOES WHERE
        //A PHONE KEEPS PICTURES AND THERE IS NOTHING TO REPORT BUT THAT IT GOT THERE
        invoke<string>("save_image", { source: image.source, path, filename })
            .then((where) => setPopupMessage(actions.ask ? t("chat.saved_to", { path: where }) : t("chat.image_saved")))
            .catch((error: unknown) => setPopupMessage(String(error)));
    };

    //ONE STEP INTO THE PICTURE, AND THE NEXT ONE IS THE WAY BACK. IT GROWS OUT OF THE POINT THAT WAS
    //POINTED AT RATHER THAN OUT OF THE MIDDLE - ZOOMING INTO A CORNER OF A PHOTOGRAPH BY PICKING IT IS
    //THE WHOLE GESTURE - AND IT IS THE SAME STEP WHETHER A MOUSE OR A SECOND TAP ASKED FOR IT
    const zoomAt = (box: DOMRect, x: number, y: number) =>
    {
        if (zoom)
        {
            setZoom(null);

            return;
        }

        setZoom(
        {
            scale: ZOOM,
            x: ((x - box.left) / box.width) * 100,
            y: ((y - box.top) / box.height) * 100,
        });
    };

    //THE PRESS THAT ASKS FOR IT. A MOUSE ASKS ONCE - IT IS THE MAGNIFYING GLASS THE CURSOR IS ALREADY
    //DRAWN AS - AND A FINGER ASKS TWICE, WHICH IS WHAT EVERY PHONE GALLERY DOES: A TAP ON A PICTURE IS
    //SOMEBODY PUTTING THE ROOM AWAY OR MISSING THE PICTURE AS OFTEN AS IT IS SOMEBODY ZOOMING, AND A
    //LIGHTBOX THAT JUMPED ON THE FIRST OF THEM IS ONE NOBODY CAN LOOK AT.
    //IT IS COUNTED ON THE CLICK AND NOT ON THE touchend BEHIND IT, BECAUSE THE CLICK IS THE EVENT BOTH
    //POINTERS ACTUALLY ARRIVE AS - A TAP SYNTHESIZES ONE - SO THERE IS ONE PATH HERE AND NOT TWO
    const zoomPicture = (event: React.MouseEvent<HTMLImageElement>) =>
    {
        const box = (zoomRef.current ?? event.currentTarget).getBoundingClientRect();

        //A PINCH IS NOT A TAP, AND NEITHER IS A DRAG - ANY CLICK EITHER OF THEM LEAVES BEHIND IS NOT ONE
        if (pinchedRef.current || pannedRef.current)
        {
            pinchedRef.current = false;
            pannedRef.current = false;
            tapRef.current = null;

            return;
        }

        if (!touchPointer)
        {
            zoomAt(box, event.clientX, event.clientY);

            return;
        }

        const now = performance.now();
        const last = tapRef.current;

        //A SECOND TAP THAT LANDED SOMEWHERE ELSE OR ARRIVED TOO LATE IS THE FIRST OF THE NEXT PAIR
        tapRef.current = { at: now, x: event.clientX, y: event.clientY };

        if (!last || now - last.at > TAP_AGAIN) return;
        if (Math.hypot(event.clientX - last.x, event.clientY - last.y) > TAP_SLOP) return;

        tapRef.current = null;

        zoomAt(box, event.clientX, event.clientY);
    };

    //AND TWO FINGERS, WHICH IS THE SAME THING WITHOUT THE STEPS. THE SPAN BETWEEN THEM IS THE FACTOR AND
    //THE POINT BETWEEN THEM IS WHAT IT GROWS OUT OF, BOTH TAKEN ONCE WHEN THEY LAND
    const pinchAt = (touches: React.TouchList, box: DOMRect) =>
    {
        const [first, second] = [touches[0], touches[1]];

        const span = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);

        return {
            span,
            x: (((first.clientX + second.clientX) / 2 - box.left) / box.width) * 100,
            y: (((first.clientY + second.clientY) / 2 - box.top) / box.height) * 100,
        };
    };

    const onPinchStart = (event: React.TouchEvent<HTMLDivElement>) =>
    {
        if (event.touches.length !== 2 || !zoomRef.current)
        {
            pinchRef.current = null;

            return;
        }

        const at = pinchAt(event.touches, zoomRef.current.getBoundingClientRect());

        //A PINCH THAT STARTS ON AN ALREADY ZOOMED PICTURE CARRIES ON FROM WHERE IT IS, AND MOVES THE
        //ANCHOR TO WHERE THE FINGERS ACTUALLY ARE
        const scale = zoom?.scale ?? 1;

        pinchRef.current = { span: at.span, scale, x: at.x, y: at.y, live: scale };
    };

    const onPinchMove = (event: React.TouchEvent<HTMLDivElement>) =>
    {
        const start = pinchRef.current;
        const picture = zoomRef.current;

        if (!start || event.touches.length !== 2 || !picture) return;

        const first = event.touches[0];
        const second = event.touches[1];
        const span = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);

        const scale = Math.min(ZOOM_MAX, Math.max(1, start.scale * (span / start.span)));

        //STRAIGHT ONTO THE ELEMENT WHILE THE FINGERS ARE DOWN: SIXTY RENDERS A SECOND OF A TRANSFORM IS
        //WORK FOR NOTHING, AND WHAT REACT OWNS IS WHERE THE PICTURE ENDS UP
        picture.style.transition = "none";
        picture.style.transformOrigin = `${start.x}% ${start.y}%`;
        picture.style.transform = `scale(${scale})`;

        pinchRef.current = { ...start, live: scale };
    };

    const onPinchEnd = (event: React.TouchEvent<HTMLDivElement>) =>
    {
        const start = pinchRef.current;

        if (!start || event.touches.length >= 2) return;

        pinchRef.current = null;

        const picture = zoomRef.current;

        //WHAT WAS WRITTEN ONTO THE ELEMENT GOES BACK TO THE CLASSES, WHICH IS WHERE THE SAME NUMBERS
        //ARRIVE A RENDER LATER - THE DRAWERS HAND THEIRS BACK THE SAME WAY
        if (picture)
        {
            picture.style.transition = "";
            picture.style.transform = "";
            picture.style.transformOrigin = "";
        }

        //ALL THE WAY BACK OUT IS THE PICTURE AS IT ARRIVED, AND NOT A ZOOM OF ONE
        setZoom(start.live <= 1.01 ? null : { scale: start.live, x: start.x, y: start.y });
    };

    //AND ONE FINGER ON A PICTURE THAT IS ALREADY ZOOMED, WHICH IS HOW EVERYBODY LOOKS AROUND ONE: THE
    //PICTURE FOLLOWS THE FINGER RATHER THAN HAVING TO BE ZOOMED OUT OF AND BACK INTO SOMEWHERE ELSE.
    //IT IS THE *ANCHOR* THAT MOVES AND NOT A TRANSLATION BESIDE IT, SO WHERE SOMEBODY IS LOOKING STAYS
    //THE ONE THING THE ZOOM IS EVER SAID IN - A PERCENT OF THE PICTURE, WHICH SURVIVES THE WINDOW BEING
    //RESIZED UNDER IT. AN ANCHOR IS A FIXED POINT, SO MOVING IT BY d MOVES THE PICTURE BY -(scale - 1)d
    const onPanStart = (event: React.TouchEvent<HTMLDivElement>) =>
    {
        const touch = event.touches[0];

        if (event.touches.length !== 1 || !zoom || !touch)
        {
            panRef.current = null;

            return;
        }

        panRef.current = { x: touch.clientX, y: touch.clientY, ox: zoom.x, oy: zoom.y, live: zoom };
    };

    const onPanMove = (event: React.TouchEvent<HTMLDivElement>) =>
    {
        const start = panRef.current;
        const touch = event.touches[0];
        const picture = zoomRef.current;

        if (!start || event.touches.length !== 1 || !touch || !picture) return;

        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;

        //UNTIL IT HAS TRAVELLED, THIS IS STILL A TAP OR A HOLD AND NOT A DRAG
        if (!pannedRef.current && Math.hypot(dx, dy) < PAN_SLOP) return;

        pannedRef.current = true;

        //THE LAYOUT SIZE AND NOT THE BOUNDING BOX: THE ANCHOR IS A PERCENT OF THE PICTURE AS IT WOULD
        //STAND UNZOOMED, WHILE getBoundingClientRect ALREADY HAS THE SCALE IN IT
        const reach = start.live.scale - 1;
        const x = Math.min(100, Math.max(0, start.ox - (dx / (reach * picture.offsetWidth)) * 100));
        const y = Math.min(100, Math.max(0, start.oy - (dy / (reach * picture.offsetHeight)) * 100));

        //STRAIGHT ONTO THE ELEMENT WHILE THE FINGER IS DOWN, EXACTLY AS THE PINCH AND THE DRAWERS ARE
        picture.style.transition = "none";
        picture.style.transformOrigin = `${x}% ${y}%`;

        panRef.current = { ...start, live: { ...start.live, x, y } };
    };

    const onPanEnd = () =>
    {
        const start = panRef.current;

        panRef.current = null;

        if (!start || !pannedRef.current) return;

        const picture = zoomRef.current;

        //BACK TO THE CLASSES AND TO THE STATE, WHERE THE SAME ANCHOR ARRIVES A RENDER LATER
        if (picture)
        {
            picture.style.transition = "";
            picture.style.transformOrigin = "";
        }

        setZoom(start.live);
    };

    const volumeWrites = useRef(Promise.resolve());
    const effectiveMediaVolume = Math.min(config.media_volume, config.output_volume);

    useEffect(() =>
    {
        setSettings((previous) => previous && !previous.server ? {
            ...previous,
            rows: previous.rows.map((row) =>
            {
                if (row.row !== "item" || row.item.value.kind !== "volume") return row;
                const value = row.item.value.value;
                switch (row.item.key)
                {
                    case "media_volume":
                        return { row: "item", item: { ...row.item, value: { kind: "volume", value: {
                            ...value, max: config.output_volume, percent: effectiveMediaVolume,
                        } } } };
                    case "output_volume":
                        return { row: "item", item: { ...row.item, value: { kind: "volume", value: {
                            ...value, percent: config.output_volume,
                        } } } };
                    default: return row;
                }
            }),
        } : previous);
    }, [effectiveMediaVolume, config.output_volume]);

    const updatePlaybackVolume = (key: "media_volume" | "output_volume", percent: number) =>
    {
        const wanted = key === "media_volume" ? Math.min(percent, config.output_volume) : percent;
        setConfig((previous) => ({ ...previous, [key]: wanted }));
        volumeWrites.current = volumeWrites.current
            .then(() => invoke<number>("set_client_volume", { key, percent: wanted }))
            .then((stored) =>
            {
                if (stored !== wanted) setConfig((previous) => previous[key] === wanted ? { ...previous, [key]: stored } : previous);
            }, (error: unknown) =>
            {
                setPopupMessage(String(error));
                return invoke<ClientConfig>("get_client_config").then((stored) => setConfig((previous) =>
                    previous[key] === wanted ? { ...previous, [key]: stored[key] } : previous)).catch(console.error);
            });
    };

    const pictures: Pictures =
    {
        media: {
            volume: effectiveMediaVolume,
            max: config.output_volume,
            normalise: config.media_normalisation,
            setVolume: (percent) => updatePlaybackVolume("media_volume", percent),
        },
        auto: config.auto_show_images,
        like: (message) => reactable(message) ? () => heartMessage(message.message_id!) : null,
        remove: (message) => deletable(message) ? () => deleteMessage(message.message_id!) : null,
        show: (hash: string) =>
        {
            const front = openDmRef.current ? directPane(openDmRef.current) : currentChannelRef.current;

            setPaneByChannel((previous) => markWaiting(previous, hash, front));

            invoke("request_image", { hash }).catch((error: unknown) => setPopupMessage(String(error)));
        },

        //THE SAME ASK, MADE BY THE CAPTION COMING INTO VIEW RATHER THAN BY ANYBODY PRESSING ANYTHING -
        //AND IT IS USUALLY THE CACHE THAT ANSWERS IT, SINCE THAT IS WHY THE LINE WAS DEFERRED AT ALL
        load: (hash: string) =>
        {
            const front = openDmRef.current ? directPane(openDmRef.current) : currentChannelRef.current;

            setPaneByChannel((previous) => markLoading(previous, hash, front));

            invoke("request_image", { hash }).catch((error: unknown) => setPopupMessage(String(error)));
        },

        open: tapPicture,
        hold: (picture: HeldPicture) => pictureHold.bind(picture),
        held: pictureHold.held,
    };

    //A CLIP, PLAYED BY THE CRATE
    function playVoice(hash: string)
    {
        setPlayback(hash, 0, true);

        invoke("play_voice", { hash }).catch((error: unknown) =>
        {
            setPlayback(null, 0, false);
            setPopupMessage(String(error));
        });
    }

    const voices: Voices =
    {
        waveform: (hash: string) => waveforms[hash],
        auto: config.auto_load_voice,
        play: playVoice,
        stop: () => { invoke("play_voice", { hash: null }).catch(() => {}); },
        load: (hash: string) => { invoke("voice_waveform", { hash }).catch(() => {}); },

        seek: (hash: string, ms: number, event: React.MouseEvent, message: ChatMessage) => tapWave(event, message, () => seekVoice(hash, ms)),
    };

    function seekVoice(hash: string, ms: number)
    {
        setPlayback(hash, ms, true);

        invoke("seek_voice", { hash, ms }).catch((error: unknown) =>
        {
            setPlayback(null, 0, false);
            setPopupMessage(String(error));
        });
    }

    //ONE TAP ON A WAVEFORM SEEKS, TWO HEART IT
    function tapWave(event: React.MouseEvent, message: ChatMessage, seek: () => void)
    {
        if (!touchPointer || !reactable(message)) return seek();

        const id = message.message_id!;
        const now = performance.now();
        const last = waveTapRef.current;

        if (last && last.id === id && now - last.at <= TAP_AGAIN
            && Math.hypot(event.clientX - last.x, event.clientY - last.y) <= TAP_SLOP)
        {
            window.clearTimeout(last.timer);
            waveTapRef.current = null;

            return heartMessage(id);
        }

        if (last) window.clearTimeout(last.timer);

        const timer = window.setTimeout(() =>
        {
            if (waveTapRef.current?.timer === timer) waveTapRef.current = null;

            seek();
        }, TAP_AGAIN);

        waveTapRef.current = { at: now, x: event.clientX, y: event.clientY, id, timer };
    }

    const discardRecording = () => { invoke("discard_recording").catch(() => {}); };

    //PUSH-TO-TALK: HELD SENDS ON RELEASE, A TAP TOGGLES (tui/voice_message.rs)
    const pressRecord = () =>
    {
        //A FRESH PRESS ENDS A TAPPED ONE
        if (recordingRef.current !== null) return send("/record");

        recordPressRef.current = performance.now();
        send("/record");
    };

    const releaseRecord = () =>
    {
        const pressed = recordPressRef.current;
        recordPressRef.current = null;

        if (pressed === null || recordingRef.current === null) return;
        if (performance.now() - pressed < KEY_TAP) return;

        send("/record");
    };

    //A CANCELLED PRESS KEEPS RECORDING, AS A TAP
    const cancelRecord = () => { recordPressRef.current = null; };

    //NO LONG-PRESS SELECTION ON THE BUTTON
    const holdRecord = useCallback((node: HTMLButtonElement | null) =>
    {
        if (!node) return;

        const keep = (event: TouchEvent) => event.preventDefault();
        node.addEventListener("touchstart", keep, { passive: false });

        return () => node.removeEventListener("touchstart", keep);
    }, []);

    // SENT PM HISTORY CAN CARRY THE PEER'S NAME COLOR.
    const nameColor = (message: ChatMessage) =>
        messageColor(config, message.direct?.outgoing ? ownColors.name : message.username_color);

    const lines: Lines =
    {
        copy: copyMessage,
        nameColor,

        //THE HOLD IS THE GESTURE'S, ANYWHERE ON THE ROW - THE WORDS INCLUDED. ANDROID'S OWN TEXT SELECTION
        //IS A HOLD TOO, AND STANDING ASIDE FOR IT MEANT THE TWO CAME UP TOGETHER WHENEVER THE FINGER WAS
        //ON A LETTER, WHICH IS NEITHER OF THEM WORKING; THE SELECTION IS TURNED OFF INSTEAD, IN
        //widgets.css UNDER (hover: none). WHAT IT WAS FOR IS WHAT THE MENU DOES - THE WHOLE LINE, AS IT
        //WAS TYPED
        hold: lineHold.bind,

        held: lineHold.held,

        reacts: reactable,
        heart: heartMessage,
        reply: replyMessage,
        edits: editable,
        edit: editMessage,
        target: (message_id: number) => findMessage(pane, message_id) ?? (dm ? null : findMessage(paneByChannel[LOBBY] ?? [], message_id)),
        jump: jumpToMessage,
        tap: tapLine,
        hearts: heartsHold.bind,
        heartsHeld: heartsHold.held,
    };

    //WHETHER THE COMPOSER IS SHOWING THE LINE AS THE PANE WILL DRAW IT. THE PARSER NEVER CONSUMES WHAT IT
    //CANNOT CLOSE, WHICH IS RIGHT FOR A MESSAGE AND WRONG FOR A LINE BEING TYPED: A FORMULA HALFWAY
    //THROUGH IS A LINE WITH NO MARKUP IN IT, SO THE PANEL WENT AWAY AT EVERY KEYSTROKE INSIDE `$…$` AND
    //CAME BACK AT THE CLOSING ONE. ONCE IT IS UP IT THEREFORE STAYS UP FOR AS LONG AS THERE IS A
    //DELIMITER ON THE LINE AT ALL - WHAT IS DRAWN IS STILL ONLY EVER markup()'S OWN ANSWER, SO AN
    //UNFINISHED FORMULA SHOWS AS THE SOURCE IT STILL IS. IT DOES NOT OPEN ONE: A LINE THAT NEVER HAD
    //MARKUP IN IT IS NOT PREVIEWED BECAUSE SOMEBODY WROTE DOWN A PRICE
    const marked = hasMarkup(chatInput, config.render_math);
    const previewRef = useRef(false);
    const previewing = marked || (previewRef.current && /[$`*_~[\]]/.test(chatInput));

    useEffect(() => { previewRef.current = previewing; });

    //WHAT THE PALETTE WOULD SHOW IF ITS VOCABULARY WERE ALREADY IN HAND
    //WHO AN @ CAN NAME, US LEFT OUT
    const mentionable = useMemo(() =>
    {
        const names = new Set([...users.map((user) => user.username), ...(offline ?? []).map((user) => user.username)]);
        names.delete(username);

        return [...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    }, [users, offline, username]);

    const shape = useMemo<PaletteShape>(
        () => (dismissed ? { mode: "hidden" } : analyze(chatInput, commands, mentionable)),
        [chatInput, commands, mentionable, dismissed],
    );

    const wanted = shape.mode === "pending" ? shape.arg.values : null;

    //THE ONE VOCABULARY THAT IS ALSO A QUESTION ABOUT WHAT WAS TYPED: WHAT SITS BESIDE A HALF-TYPED PATH
    //IS A DIFFERENT ANSWER AT EVERY KEYSTROKE, WHILE EVERY OTHER SET IS THE SAME LIST WHATEVER IS IN THE LINE
    const typedPath = shape.mode === "pending" && (wanted === "paths" || wanted === "images") ? shape.typed : "";

    //ASKED FOR EVERY TIME THE CARET LANDS ON SUCH A PARAMETER, AND DROPPED THE MOMENT IT LEAVES - THE
    //MONITORS ARE THE REASON: ONE PLUGGED IN MID-SESSION IS STILL SUPPOSED TO SHOW UP HERE
    useEffect(() =>
    {
        if (wanted === null)
        {
            setVocabulary({ kind: "free", values: [] });
            return;
        }

        let live = true;

        invoke<VocabularyValue[]>("get_vocabulary", { values: wanted, typed: typedPath })
            .then((values) => { if (live) setVocabulary({ kind: wanted, values }); })
            .catch(() => {});

        return () => { live = false; };
    }, [wanted, typedPath]);

    const palette = useMemo<PaletteState>(() =>
    {
        if (shape.mode !== "pending") return shape;

        //STILL WAITING ON THE ANSWERS - THE SIGNATURE HINT SAYS WHAT THE PARAMETER IS IN THE MEANTIME
        if (vocabulary.kind !== shape.arg.values) return { mode: "signature", entry: shape.entry, active: shape.active };

        const matches = vocabulary.values.filter((value) => value.value.toLowerCase().startsWith(shape.typed));

        //A TYPO IS NOT A REASON TO GO BLANK
        if (matches.length === 0) return { mode: "signature", entry: shape.entry, active: shape.active };

        return { mode: "values", arg: shape.arg, matches, start: shape.start };
    }, [shape, vocabulary]);

    //A MENU IS OPEN: NAVIGABLE, AND COMPLETABLE. A SIGNATURE HINT IS NEITHER - IT IS ONLY THERE TO BE READ
    const active = palette.mode === "menu" || palette.mode === "values";

    const count = palette.mode === "menu" ? palette.entries.length : palette.mode === "values" ? palette.matches.length : 0;

    //A FULLY TYPED WORD WINS THE SELECTION, OTHERWISE IT STAYS WHERE IT WAS. WITHOUT THIS, "/screens"
    //HIGHLIGHTS "/screen" AND ENTER RUNS THE WRONG COMMAND
    const exact = useMemo(() =>
    {
        if (palette.mode === "menu") return palette.entries.findIndex((entry) => entryTyped(entry, chatInput));

        if (palette.mode === "values")
        {
            const typed = chatInput.slice(palette.start).trim().toLowerCase();

            return palette.matches.findIndex((value) => value.value.toLowerCase() === typed);
        }

        return -1;
    }, [palette, chatInput]);

    useEffect(() =>
    {
        if (exact >= 0) setSelected(exact);
        else setSelected((previous) => Math.min(previous, Math.max(count - 1, 0)));
    }, [exact, count]);

    //KEEP THE SELECTION IN VIEW, THE WAY THE TUI SCROLLS ITS OWN POPUP RATHER THAN PINNING THE ROW
    useEffect(() => { selectedRef.current?.scrollIntoView({ block: "nearest" }); }, [selected, palette]);

    //THE BOX OWNS THE KEYBOARD WHILE IT IS UP, WHICH IN A WINDOW MEANS TAKING THE FOCUS OFF THE INPUT LINE.
    //THE DEPENDENCY IS WHETHER IT IS OPEN AND NOT THE BOX ITSELF - EVERY ROW EDITED IS A NEW OBJECT, AND
    //FOCUSING ON EACH OF THEM WOULD TAKE IT BACK OFF THE ROW BEING TYPED INTO
    const settingsOpen = settings !== null;

    useEffect(() => { if (settingsOpen) settingsRef.current?.focus(); }, [settingsOpen]);

    //THE FILE WINDOW TAKES THE KEYBOARD TOO, SO ESC REACHES IT AND NOTHING TYPED AT IT LANDS IN THE LINE
    //BEHIND IT. THE DEPENDENCY IS WHETHER IT IS OPEN AND NOT THE LIST ITSELF, WHICH IS A NEW ARRAY EVERY
    //TIME THE SERVER ANSWERS
    const filesOpen = files !== null;

    useEffect(() => { if (filesOpen) filesRef.current?.focus(); }, [filesOpen]);

    //THE PINNED MESSAGES TAKE IT THE SAME WAY, SO ESC REACHES THEM AND NOTHING TYPED AT THEM LANDS IN
    //THE LINE BEHIND
    const pinsOpen = pins !== null;

    useEffect(() => { if (pinsOpen) pinsRef.current?.focus(); }, [pinsOpen]);

    //WHO IS SHARING. NOT send(): THE SERVER COUNTS PACKETS, AND THIS ONE HAS TO WAIT OUT WHATEVER THE
    //USER JUST DID - A /screens ON THE HEELS OF AN /attach IS WHAT THE SERVER CALLS SPAM
    const askScreens = () => { invoke("refresh_screens").catch(() => {}); };

    //ONE DOOR FOR BOTH HALVES OF THE SUBJECT: WHICH OF OUR SCREENS TO SHARE, AND WHOSE TO WATCH. THE
    //MONITORS ARE ASKED OF THE SAME VOCABULARY THE PALETTE USES, AND THE SHARERS OF THE SERVER, BECAUSE
    //IT ONLY EVER ANSWERS THAT QUESTION AND NEVER VOLUNTEERS IT
    const openScreens = () =>
    {
        setScreensOpen(true);

        invoke<VocabularyValue[]>("get_vocabulary", { values: "monitors", typed: "" })
            .then((values) => setMonitors(values.map((value) => value.value)))
            .catch(() => setMonitors([]));

        askScreens();
    };

    //SOMEBODY ELSE'S SCREEN, DRAWN HERE RATHER THAN IN A WINDOW OF THE CRATE'S OWN. THE FRAMES ARRIVE ON A
    //BINARY CHANNEL, AND WHAT IS ON IT DEPENDS ON WHAT THIS WEBVIEW CAN DO: H.264 WHERE IT HAS A DECODER
    //OF ITS OWN, AND OTHERWISE JPEG, DECODED FOR US ON THE OTHER SIDE OF THE BRIDGE
    useEffect(() =>
    {
        if (!watching) return;

        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");

        if (!canvas || !context) return;

        let live = true;
        let decoder: VideoDecoder | null = null;
        let started = false;  //A DECODER CANNOT START ANYWHERE BUT A KEYFRAME
        let drawing = false;  //ONE PICTURE AT A TIME - THE NEXT FRAME IS NEWER THAN THE ONE BEING DECODED
        let stamp = 0;

        //THE CANVAS'S OWN BOX, IN DEVICE PIXELS. A SHARE IS SOMEBODY'S WHOLE MONITOR AND THE PANE IS SMALLER
        //THAN THAT, SO THIS IS WHAT THE PICTURE IS ACTUALLY BEING LOOKED AT - MEASURED AND NOT ASSUMED,
        //SINCE A WINDOW IS RESIZED WHILE THE SHARE RUNS AND A HIDDEN PANE HAS NO BOX AT ALL
        let box = { width: 0, height: 0 };

        const measure = () =>
        {
            const ratio = window.devicePixelRatio || 1;

            box = { width: canvas.clientWidth * ratio, height: canvas.clientHeight * ratio };
        };

        measure();

        const observer = new ResizeObserver((entries) =>
        {
            //THE DEVICE BOX WHERE THE BROWSER REPORTS IT, SINCE THAT IS THE ONE WITHOUT A ROUNDING ERROR
            const device = entries[0]?.devicePixelContentBoxSize?.[0];

            if (device) box = { width: device.inlineSize, height: device.blockSize };
            else measure();
        });

        observer.observe(canvas);

        //RESIZING A CANVAS RESETS EVERYTHING ABOUT ITS CONTEXT, SO THE SCALING QUALITY IS ASKED FOR AGAIN
        const resize = (surface: HTMLCanvasElement, target: CanvasRenderingContext2D, width: number, height: number) =>
        {
            if (surface.width === width && surface.height === height) return;

            surface.width = width;
            surface.height = height;

            target.imageSmoothingEnabled = true;
            target.imageSmoothingQuality = "high";
        };

        //THE STEPS OF THE WAY DOWN. TWO, BECAUSE EACH HALVING READS THE ONE BEFORE IT
        const scratch = [0, 1].map(() =>
        {
            const surface = document.createElement("canvas");

            return { surface, context: surface.getContext("2d") };
        });

        const paint = (frame: CanvasImageSource, width: number, height: number) =>
        {
            //THE CANVAS IS THE SIZE THE PICTURE IS LOOKED AT, NOT THE SIZE IT WAS SENT: A BACKING STORE
            //BIGGER THAN ITS BOX IS SCALED DOWN BY THE COMPOSITOR IN ONE BILINEAR TAP, AND FOUR TAPS OF A
            //1080p SCREEN DRAWN AT 1000 WIDE IS EXACTLY THE ALIASING THAT TURNS TEXT INTO PIXELS. THE ASPECT
            //IS KEPT, SO THE object-contain ON THE ELEMENT HAS NOTHING LEFT TO DO. IT IS NEVER SCALED *UP*
            //HERE - A PANE BIGGER THAN THE SHARE IS THE ONE CASE THE COMPOSITOR HANDLES PERFECTLY WELL
            const fit = Math.min((box.width || width) / width, (box.height || height) / height, 1);

            const drawnWidth = Math.max(1, Math.round(width * fit));
            const drawnHeight = Math.max(1, Math.round(height * fit));

            resize(canvas, context, drawnWidth, drawnHeight);

            //AND THE WAY DOWN IS HALVED RATHER THAN TAKEN AT ONCE. A BILINEAR TAP AVERAGES A 2x2 BLOCK
            //EXACTLY, WHICH IS THE BOX FILTER THE TUI GETS OUT OF ITS SAMPLER FOR NOTHING; ASKED FOR MORE
            //THAN THAT IT READS FOUR PIXELS OUT OF SIXTEEN AND DROPS THE REST
            let source = frame;
            let sourceWidth = width;
            let sourceHeight = height;
            let step = 0;

            while (sourceWidth >= drawnWidth * 2 && sourceHeight >= drawnHeight * 2)
            {
                const { surface, context: half } = scratch[step % scratch.length];

                if (!half) break;

                const halfWidth = Math.max(drawnWidth, Math.round(sourceWidth / 2));
                const halfHeight = Math.max(drawnHeight, Math.round(sourceHeight / 2));

                resize(surface, half, halfWidth, halfHeight);
                half.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, halfWidth, halfHeight);

                source = surface;
                sourceWidth = halfWidth;
                sourceHeight = halfHeight;

                step += 1;
            }

            //THE SOURCE RECTANGLE IS NAMED AND NOT ASSUMED. H.264 ENCODES IN WHOLE MACROBLOCKS, SO A 900-ROW
            //SCREEN TRAVELS AS 912 ROWS WITH THE LAST TWELVE PADDED OUT, AND A DECODER THAT HANDS OVER THE
            //CODED FRAME RATHER THAN THE VISIBLE ONE PUTS THAT PADDING ALONG THE BOTTOM EDGE. NAMING THE
            //RECTANGLE CROPS IT WHERE THAT HAPPENS AND CHANGES NOTHING WHERE IT DOES NOT
            context.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, drawnWidth, drawnHeight);
        };

        const closeDecoder = () =>
        {
            if (decoder && decoder.state !== "closed") decoder.close();
            decoder = null;
        };

        const watchFrames = (channel: Channel<ArrayBuffer>, decode: boolean) =>
        {
            void invoke("watch_frames", { channel, decode }).catch((error: unknown) =>
            {
                if (live) setViewerError(String(error));
            });
        };

        let bridging = false;

        const watchThroughBridge = () =>
        {
            if (!live || bridging) return;

            bridging = true;
            closeDecoder();
            setDecoding("bridge");

            // USE A NEW CHANNEL SO QUEUED H.264 PACKETS CAN NEVER REACH THE JPEG HANDLER.
            const channel = new Channel<ArrayBuffer>();
            channel.onmessage = (data) =>
            {
                if (!live || drawing) return;

                drawing = true;
                createImageBitmap(new Blob([data], { type: "image/jpeg" }))
                    .then((bitmap) =>
                    {
                        try { if (live) paint(bitmap, bitmap.width, bitmap.height); }
                        finally { bitmap.close(); }
                    })
                    .catch(() => {})
                    .finally(() => { drawing = false; });
            };

            watchFrames(channel, true);
        };

        void (async () =>
        {
            const config = await h264Config();

            if (!live) return;
            if (!config) return watchThroughBridge();

            // WebCodecs can report H.264 support even when its decoder fails on the stream.
            try
            {
                decoder = new VideoDecoder(
                {
                    output: (frame) =>
                    {
                        try
                        {
                            const rect = frame.visibleRect;
                            if (live && !bridging) paint(frame, rect?.width ?? frame.displayWidth, rect?.height ?? frame.displayHeight);
                        }
                        finally { frame.close(); }
                    },
                    error: watchThroughBridge,
                });

                decoder.configure(config);
            }
            catch
            {
                watchThroughBridge();
                return;
            }

            if (bridging) return;

            setDecoding("webview");

            const channel = new Channel<ArrayBuffer>();
            channel.onmessage = (data) =>
            {
                if (!live || !decoder || decoder.state !== "configured") return;

                const bytes = new Uint8Array(data);
                const key = isKeyFrame(bytes);

                //A DELTA FRAME BEFORE THE FIRST KEY ONE IS PREDICTED FROM A PICTURE NOBODY HAS
                if (!started && !key) return;

                started = true;

                try
                {
                    decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: stamp, data: bytes }));
                    stamp += 33333;
                }
                catch { watchThroughBridge(); }
            };

            watchFrames(channel, false);
        })();

        return () =>
        {
            live = false;

            observer.disconnect();

            setDecoding("");
            invoke("drop_frames").catch(() => {});

            closeDecoder();
        };
    }, [watching]);

    //THE PICTURE HAS THE WHOLE WINDOW, SO THE WAY BACK HAS TO BE A KEY AS WELL AS A BUTTON - AND THERE IS
    //NO COMPOSER UNDER IT TO TAKE THE KEYSTROKE FIRST. ONE SOMEBODY SENT IS THE SAME SITUATION, AND IT
    //STANDS OVER THE OTHER: A PICTURE OPENED WHILE WATCHING A SCREEN IS WHAT THE KEY IS ABOUT
    useEffect(() =>
    {
        if (!theater && !lightbox) return;

        const onKey = (event: KeyboardEvent) =>
        {
            if (event.key !== "Escape") return;

            event.preventDefault();

            if (zoom) setZoom(null);
            else if (lightbox) closeLightbox();
            else setView("chat");
        };

        window.addEventListener("keydown", onKey);

        return () => window.removeEventListener("keydown", onKey);
    }, [theater, lightbox, zoom]);

    //Ctrl+R IS PUSH-TO-TALK, ESC DISCARDS
    useEffect(() =>
    {
        if (!connected || !hasRecord) return;

        const down = (event: KeyboardEvent) =>
        {
            if (event.key === "Escape" && recordingRef.current !== null)
            {
                event.preventDefault();
                event.stopImmediatePropagation();

                return discardRecording();
            }

            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "r") return;

            event.preventDefault();

            if (!event.repeat) pressRecord();
        };

        const up = (event: KeyboardEvent) =>
        {
            if (event.key.toLowerCase() === "r") releaseRecord();
        };

        window.addEventListener("keydown", down, true);
        window.addEventListener("keyup", up, true);

        return () =>
        {
            window.removeEventListener("keydown", down, true);
            window.removeEventListener("keyup", up, true);
        };
    }, [connected, hasRecord]);

    //A PANE THAT WAS display:none WHILE THE SCREEN WAS IN FRONT COMES BACK WITH ITS SCROLL WHERE THE BROWSER
    //LEFT IT, WHICH IS NOT NECESSARILY THE BOTTOM IT WAS PINNED TO
    useEffect(() =>
    {
        if (view !== "chat" || !pinnedRef.current) return;

        const node = paneRef.current;

        if (node) node.scrollTop = node.scrollHeight;
    }, [view]);

    const closeFiles = () =>
    {
        setFiles(null);
        setFilter("");

        if (!narrow) chatInputRef.current?.focus();
    };

    const closePins = () =>
    {
        setPins(null);

        if (!narrow) chatInputRef.current?.focus();
    };

    //THE COMPOSER IS WHERE TYPING GOES, WHEREVER THE CLICK BEFORE IT LANDED. THE TERMINAL HAD NOWHERE ELSE
    //FOR A KEYPRESS TO GO; A WINDOW DOES, AND A CHARACTER TYPED AT A MEMBER LIST WOULD OTHERWISE BE LOST.
    //A SHORTCUT, A DIALOG, OR A FIELD THAT ALREADY HAS THE KEYBOARD IS NOT OURS TO TAKE IT FROM
    useEffect(() =>
    {
        if (!connected || settingsOpen || filesOpen || pinsOpen || screensOpen || tofu || editing) return;

        const onKey = (event: KeyboardEvent) =>
        {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key.length !== 1 && event.key !== "Backspace") return;

            const focused = document.activeElement;
            if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) return;

            chatInputRef.current?.focus();
        };

        window.addEventListener("keydown", onKey);

        return () => window.removeEventListener("keydown", onKey);
    }, [connected, settingsOpen, filesOpen, pinsOpen, screensOpen, tofu, editing]);

    useEffect(() => { settingsRowRef.current?.scrollIntoView({ block: "nearest" }); }, [settings?.selected]);

    useEffect(() => { pickerRowRef.current?.scrollIntoView({ block: "nearest" }); }, [settings?.picker?.selected]);

    const channels = useMemo(() =>
    {
        const set = new Set(activeChannels);
        set.add(currentChannel);
        set.add(LOBBY);

        return Array.from(set).sort((a, b) =>
        {
            if (a === LOBBY) return -1;
            if (b === LOBBY) return 1;

            return a.localeCompare(b);
        });
    }, [activeChannels, currentChannel]);

    //THE CONVERSATIONS, IN AN ORDER THAT DOES NOT MOVE UNDER THE POINTER - A LIST SORTED BY WHAT ARRIVED
    //LAST WOULD PUT THE ROW BEING CLICKED SOMEWHERE ELSE THE MOMENT SOMEBODY TYPED
    const directs = useMemo(
        (): DirectChat[] => dms.map((username) => ({ username, unread: directUnread.get(username) ?? 0 }))
            .sort((a, b) => a.username.localeCompare(b.username)),
        [dms, directUnread],
    );

    //EVERY EDIT OF THE BOX GOES THROUGH HERE, BECAUSE EVERY ONE OF THEM IS "THE SAME BOX, ONE ROW LATER"
    const editSettings = (change: (box: SettingsBox) => SettingsBox | null) =>
        setSettings((previous) => (previous ? change(previous) : previous));

    const closeSettings = () =>
    {
        setSettings(null);

        if (!narrow) chatInputRef.current?.focus();
    };

    //THE PHONE ALREADY HAS ONE NAVIGATION CONTROL, AND EVERYBODY EXPECTS IT TO CLOSE WHATEVER IS IN
    //FRONT RATHER THAN THE PROGRAM. THE ACTIVITY ASKS THIS FUNCTION BEFORE IT LETS A BACK PRESS THROUGH,
    //AND true IS "IT WAS SPENT HERE" - WITH NOTHING IN FRONT IT ANSWERS false AND BACK MEANS WHAT IT
    //ALWAYS DID. IT IS HUNG ON THE WINDOW AND NOT PARKED IN THE HISTORY BECAUSE WHAT COVERS THE
    //CONVERSATION IS STATE AND NOT A NAVIGATION: TauriActivity TURNS THE WEBVIEW'S OWN BACK HANDLING OFF,
    //SO AN ENTRY PUSHED FOR A DRAWER WAS NEVER SPENT BY ANYTHING.
    //IT IS WRITTEN ON EVERY RENDER, SINCE IT READS THIS RENDER'S STATE AND HAS TO CLOSE WHAT IS ACTUALLY
    //THERE - A LIST OF DEPENDENCIES WOULD BE THE SAME LIST TWICE, AND THE STALE ONE WOULD CLOSE NOTHING
    const addOpen = connected && adding;

    useEffect(() =>
    {
        const host = window as Window & { __why2Back?: () => boolean };

        host.__why2Back = () =>
        {
            if (!window.dispatchEvent(new Event("why2-exit-media-fullscreen", { cancelable: true }))) return true;
            if (document.fullscreenElement) { void document.exitFullscreen(); return true; }
            //WHATEVER IS ON TOP, IN THE ORDER THEY STACK - AND A PICTURE SOMEBODY HAS ZOOMED INTO IS
            //ONE MORE LAYER THAN THE PICTURE ITSELF
            if (lightbox && zoom) setZoom(null);
            else if (lightbox) closeLightbox();
            else if (theater) setView("chat");
            else if (card) setCard(null);
            else if (editing) setEditing(false);
            else if (addOpen) closeAdd();
            else if (account) closeAccount();
            else if (screensOpen) setScreensOpen(false);
            else if (pinsOpen) closePins();
            else if (filesOpen) closeFiles();
            else if (settingsOpen) closeSettings();
            else if (drawer !== null) setDrawer(null);
            else if (recording !== null) discardRecording();
            else if (editTarget) stopEditing();
            else if (replyTo) setReplyTo(null);
            else return false;

            return true;
        };

        return () => { delete host.__why2Back; };
    });

    //WRITE ONE ROW BACK INTO THE BOX
    const withRow = (box: SettingsBox, index: number, change: (item: SettingsItem) => SettingsItem): SettingsBox =>
    ({
        ...box,
        rows: box.rows.map((row, position) => (position === index && row.row === "item"
            ? { row: "item", item: change(row.item) }
            : row)),
    });

    //FLIP ONE TOGGLE. A CLIENT ROW IS WRITTEN THROUGH IMMEDIATELY - A SERVER ROW IS NOT OURS TO WRITE,
    //SO IT IS HELD UNTIL Save AND SENT IN ONE GO. THE WRITE IS DONE HERE AND NOT INSIDE THE UPDATER:
    //AN UPDATER MAY RUN TWICE, AND client.toml WOULD BE WRITTEN TWICE WITH IT
    const setToggle = (index: number, on: boolean) =>
    {
        const box = settings;
        if (!box) return;

        const row = box.rows[index];
        if (row.row !== "item" || row.item.value.kind !== "toggle") return;

        //THE THREE INTERFACE KEYS ARE WHAT THE PANE DRAWS ITSELF FROM, SO THE WINDOW FOLLOWS AT ONCE
        if (!box.server)
        {
            invoke<ClientConfig>("set_client_setting", { key: row.item.key, on })
                .then((stored) => setConfig((previous) => ({ ...stored, media_volume: previous.media_volume, output_volume: previous.output_volume })))
                .catch((error: unknown) => setPopupMessage(String(error)));
        }

        editSettings((current) => withRow({ ...current, selected: index, confirm: false }, index,
            (item) => ({ ...item, value: { kind: "toggle", value: on }, changed: item.changed || current.server })));
    };

    //SLIDE ONE VOLUME. THE BRIDGE KEEPS THE CEILING, SO WHAT IT STORED IS WHAT THE ROW ENDS UP DRAWING -
    //THE BAR MOVES AT ONCE ALL THE SAME, BECAUSE A SLIDER THAT WAITS FOR A ROUND TRIP PER ARROW IS NOT ONE
    const setVolume = (index: number, percent: number, max: number) =>
    {
        const box = settings;
        if (!box) return;

        const row = box.rows[index];
        if (row.row !== "item" || row.item.value.kind !== "volume") return;

        const wanted = Math.min(Math.max(percent, 0), max);
        if (wanted === row.item.value.value.percent) return;

        const write = (stored: number) => editSettings((current) => withRow({ ...current, selected: index, confirm: false }, index,
            (item) => (item.value.kind === "volume"
                ? { ...item, value: { kind: "volume", value: { ...item.value.value, percent: stored } } }
                : item)));

        if (row.item.key === "media_volume" || row.item.key === "output_volume")
        {
            updatePlaybackVolume(row.item.key, wanted);
            return;
        }

        write(wanted);

        invoke<number>("set_client_volume", { key: row.item.key, percent: wanted })
            .then((stored) => { if (stored !== wanted) write(stored); })
            .catch((error: unknown) => setPopupMessage(String(error)));
    };

    //ANSWER THE ROW THE PICKER WAS OPENED BY - A DEVICE OR THE SERVER TO OPEN ON, WHICH IS ONE LIST OF
    //id/label PAIRS EITHER WAY AND TWO DIFFERENT PLACES TO WRITE IT. A RUNNING CALL REBUILDS ITS STREAMS
    //ON A DEVICE WITHOUT BEING DROPPED, WHICH IS WHY THAT ROW MAY BE TOUCHED MID-SESSION AT ALL
    const setPicked = (index: number, id: string) =>
    {
        const box = settings;
        if (!box) return;

        const row = box.rows[index];
        if (row.row !== "item") return;

        const value = row.item.value;
        if ((value.kind !== "device" && value.kind !== "choice") || value.value.id === id) return;

        const command = value.kind === "device" ? "set_client_device" : "set_client_choice";

        invoke(command, { key: row.item.key, id }).catch((error: unknown) => setPopupMessage(String(error)));

        editSettings((current) => withRow({ ...current, selected: index, confirm: false }, index,
            (item) => (value.kind === "device"
                ? { ...item, value: { kind: "device", value: { id, input: value.value.input } } }
                : { ...item, value: { kind: "choice", value: { ...value.value, id } } })));
    };

    //LEFT/RIGHT: FLIP A TOGGLE, SLIDE A VOLUME, STEP A NUMBER, OR CYCLE A DEVICE WITHOUT OPENING THE PICKER
    const adjustRow = (direction: number) =>
    {
        const box = settings;
        if (!box) return;

        const row = box.rows[box.selected];
        if (row.row !== "item") return;

        //A TOGGLE ONLY HAS TWO STATES, SO EITHER DIRECTION MEANS THE OTHER ONE
        if (row.item.value.kind === "toggle")
        {
            if ((direction > 0) !== row.item.value.value) setToggle(box.selected, direction > 0);
            return;
        }

        if (row.item.value.kind === "volume")
        {
            const { percent, max, step } = row.item.value.value;

            setVolume(box.selected, percent + direction * step, max);
            return;
        }

        if (row.item.value.kind === "device")
        {
            const { id, input } = row.item.value.value;
            const entries = deviceEntries(box.devices, id, input);

            const current = Math.max(entries.findIndex((entry) => entry.id === id), 0);
            const next = (current + direction + entries.length) % entries.length;

            setPicked(box.selected, entries[next].id);
            return;
        }

        //THE SAME CYCLE OVER THE SERVER LIST, None INCLUDED - IT IS THE FIRST ENTRY AND NOT A SPECIAL CASE
        if (row.item.value.kind === "choice")
        {
            const { id, options } = row.item.value.value;
            const entries = choiceEntries(options, row.item.value.value.none);

            const current = Math.max(entries.findIndex((entry) => entry.id === id), 0);
            const next = (current + direction + entries.length) % entries.length;

            setPicked(box.selected, entries[next].id);
            return;
        }

        if (row.item.value.kind !== "number") return;

        const next = row.item.value.value + direction;

        editSettings((current) => withRow(current, current.selected,
            (item) => ({ ...item, value: { kind: "number", value: next }, changed: true })));
    };

    //HAND THE EDITED ROWS TO THE BRIDGE, WHICH IS WHERE THE SOCKET IS. THEY STAY MARKED UNTIL THE SERVER
    //SAYS WHAT IT STORED - ITS ANSWER REBUILDS THEM
    const saveSettings = () =>
    {
        const box = settings;
        if (!box || !box.server || box.saving) return;

        const changed = box.rows.flatMap((row) => (row.row === "item" && row.item.changed
            ? [{ key: row.item.key, value: row.item.value, section: "", description: "", restart: row.item.restart }]
            : []));

        if (changed.length === 0) return;

        invoke("save_server_settings", { settings: changed }).catch((error: unknown) =>
        {
            setPopupMessage(String(error));

            //NOTHING WENT OUT, SO NOTHING IS COMING BACK - THE ROWS STAY EDITABLE INSTEAD OF WAITING FOREVER
            editSettings((current) => ({ ...current, saving: false }));
        });

        editSettings((current) => ({ ...current, saving: true, confirm: false }));
    };

    //THE ONE BUTTON THAT ENDS THE SESSION FOR EVERYBODY ON THE SERVER, SO IT IS ASKED TWICE - AND NEVER
    //WHILE THERE ARE EDITED ROWS IN THE BOX, WHICH THE RESTART WOULD THROW AWAY UNREAD
    const restartServer = () =>
    {
        const box = settings;
        if (!box || !box.server || box.saving || unsavedRows(box.rows)) return;

        //THE FIRST PRESS ONLY ARMS IT - THE BUTTON SAYS SO UNTIL SOMETHING CLEARS IT
        if (!box.confirm)
        {
            editSettings((current) => ({ ...current, confirm: true }));
            return;
        }

        invoke("restart_server").catch((error: unknown) => setPopupMessage(String(error)));

        //THE SERVER GOES DOWN WITH THIS, SO THERE IS NOTHING LEFT FOR THE BOX TO SHOW OR TO SAVE
        closeSettings();
    };

    //ENTER/SPACE, OR A CLICK: FLIP A TOGGLE, START TYPING INTO A VALUE, OR PRESS THE BUTTON
    const activateRow = (index: number) =>
    {
        const box = settings;
        if (!box) return;

        const row = box.rows[index];

        if (row.row === "action")
        {
            editSettings((current) => ({ ...current, selected: index }));

            if (row.action === "restart") restartServer();
            else saveSettings();

            return;
        }

        if (row.row !== "item") return;

        if (row.item.value.kind === "toggle")
        {
            setToggle(index, !row.item.value.value);
            return;
        }

        //A VOLUME HAS NOWHERE ELSE TO GO ON ⏎ THAN ONE STEP UP, THE WAY THE TUI'S DOES
        if (row.item.value.kind === "volume")
        {
            const { percent, max, step } = row.item.value.value;

            setVolume(index, percent + step, max);
            return;
        }

        //A DEVICE HAS A WHOLE LIST BEHIND IT, SO ⏎ OPENS IT RATHER THAN GUESSING WHICH ONE WAS MEANT
        if (row.item.value.kind === "device")
        {
            const { id, input } = row.item.value.value;
            const entries = deviceEntries(box.devices, id, input);

            editSettings((current) => ({
                ...current,
                selected: index,
                confirm: false,
                picker: { title: input ? t("settings.row.input_device") : t("settings.row.output_device"), entries, selected: Math.max(entries.findIndex((entry) => entry.id === id), 0), row: index },
            }));

            return;
        }

        //AND SO HAS THE SERVER LIST
        if (row.item.value.kind === "choice")
        {
            const { id, options, none } = row.item.value.value;
            const entries = choiceEntries(options, none);

            editSettings((current) => ({
                ...current,
                selected: index,
                confirm: false,
                picker: { title: row.item.label, entries, selected: Math.max(entries.findIndex((entry) => entry.id === id), 0), row: index },
            }));

            return;
        }

        //A NUMBER OR A STRING IS TYPED INTO THE ROW ITSELF
        editSettings((current) => ({ ...current, selected: index, confirm: false, edit: String(row.item.value.value) }));
    };

    //KEEP WHAT WAS TYPED, IF THE ROW CAN HOLD IT - AN UNPARSEABLE NUMBER IS NOT A CHANGE
    const commitEdit = () => editSettings((box) =>
    {
        if (box.edit === null) return box;

        const row = box.rows[box.selected];
        if (row.row !== "item") return { ...box, edit: null };

        const typed = box.edit;

        if (row.item.value.kind === "number")
        {
            const number = Number(typed.trim());

            if (typed.trim() === "" || !Number.isInteger(number) || number === row.item.value.value) return { ...box, edit: null };

            return { ...withRow(box, box.selected, (item) => ({ ...item, value: { kind: "number", value: number }, changed: true })), edit: null };
        }

        if (row.item.value.kind !== "text" || typed === row.item.value.value) return { ...box, edit: null };

        return { ...withRow(box, box.selected, (item) => ({ ...item, value: { kind: "text", value: typed }, changed: true })), edit: null };
    });

    //ONE KEYPRESS WHILE THE BOX IS UP - IT OWNS THE KEYBOARD, THE WAY THE TUI'S OVERLAY DOES
    //ONE KEYPRESS WHILE THE DEVICE LIST IS UP. IT SITS ON TOP OF THE ROWS AND TAKES THE KEYBOARD OFF THEM
    //FOR AS LONG AS IT IS OPEN - THERE IS NOTHING TO DO IN THE BOX BEHIND IT UNTIL A DEVICE IS PICKED
    const handlePickerKey = (event: React.KeyboardEvent<HTMLDivElement>, picker: Picker) =>
    {
        const move = (delta: number) => editSettings((current) => (current.picker
            ? { ...current, picker: { ...current.picker, selected: Math.min(Math.max(current.picker.selected + delta, 0), current.picker.entries.length - 1) } }
            : current));

        switch (event.key)
        {
            case "Escape": editSettings((current) => ({ ...current, picker: null })); break;

            case "ArrowUp": move(-1); break;
            case "ArrowDown": move(1); break;

            case "Home": editSettings((current) => (current.picker ? { ...current, picker: { ...current.picker, selected: 0 } } : current)); break;
            case "End": editSettings((current) => (current.picker ? { ...current, picker: { ...current.picker, selected: current.picker.entries.length - 1 } } : current)); break;

            case "Enter":
            case " ":
            {
                const chosen = picker.entries[picker.selected];

                if (chosen) setPicked(picker.row, chosen.id);

                editSettings((current) => ({ ...current, picker: null }));
                break;
            }

            default: return;
        }

        event.preventDefault();
    };

    const handleSettingsKey = (event: React.KeyboardEvent<HTMLDivElement>) =>
    {
        const box = settings;
        if (!box || box.edit !== null) return;

        if (box.picker) { handlePickerKey(event, box.picker); return; }

        //Ctrl+S SAVES FROM WHEREVER THE SELECTION IS - THE BUTTON IS AT THE BOTTOM OF A LONG LIST
        if (box.server && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s")
        {
            event.preventDefault();
            saveSettings();
            return;
        }

        //AN ARMED RESTART SURVIVES ONLY THE KEY THAT CONFIRMS IT - ANYTHING ELSE PUTS THE BUTTON BACK
        if (event.key !== "Enter" && event.key !== " ") editSettings((current) => ({ ...current, confirm: false }));

        switch (event.key)
        {
            case "Escape": closeSettings(); break;

            case "ArrowUp": editSettings((current) => ({ ...current, selected: stepRow(current.rows, current.selected, -1) })); break;
            case "ArrowDown": editSettings((current) => ({ ...current, selected: stepRow(current.rows, current.selected, 1) })); break;

            case "Home": editSettings((current) => ({ ...current, selected: landRow(current.rows, 0, 1) })); break;
            case "End": editSettings((current) => ({ ...current, selected: landRow(current.rows, current.rows.length - 1, -1) })); break;

            case "ArrowLeft": adjustRow(-1); break;
            case "ArrowRight": adjustRow(1); break;

            case "Enter":
            case " ": activateRow(box.selected); break;

            default: return;
        }

        event.preventDefault();
    };

    //ESCAPE PUTS THE PALETTE AWAY, AND ANYTHING TYPED AFTERWARDS BRINGS IT BACK
    //TELL THE BRIDGE WHETHER A MESSAGE IS BEING WRITTEN, AT MOST ONCE A TICK
    const signalTyping = (value: string) =>
    {
        const text = value.trimStart();
        const active = openDmRef.current === null && editRef.current === null && text !== "" && !text.startsWith("/");
        const now = Date.now();
        const last = typingRef.current;

        if (active === last.active && (!active || now - last.at < TYPING_TICK)) return;

        typingRef.current = { active, at: now };

        invoke("typing", { active }).catch(() => {});
    };

    const writeInput = (value: string) =>
    {
        setChatInput(value);
        setDismissed(false);
        signalTyping(value);
    };

    //WRITE THE HIGHLIGHTED ROW ONTO THE LINE, WHETHER IT IS A COMMAND OR ONE ANSWER OF A PARAMETER.
    //force IS TAB, WHICH COMPLETES WHATEVER IS HIGHLIGHTED; ENTER ONLY COMPLETES WHAT IS NOT SPELLED OUT
    //ALREADY, SO A FINISHED LINE IS SENT INSTEAD OF BEING REWRITTEN. RETURNS WHETHER THE LINE WAS TOUCHED
    //THE ROW IS THE CALLER'S WHERE THERE IS ONE. A KEY COMPLETES WHATEVER IS HIGHLIGHTED, AND A POINTER
    //MOVES THAT HIGHLIGHT ON ITS WAY IN - BUT A FINGER NEVER HOVERS ANYTHING, SO A TAP USED TO TAKE THE
    //ROW THE KEYBOARD LEFT SELECTED (THE FIRST ONE) INSTEAD OF THE ONE UNDER IT. setSelected IS NO ANSWER
    //TO THAT EITHER: THE STATE IT WRITES IS NOT READABLE UNTIL THE NEXT RENDER
    const complete = (force: boolean, row?: number): boolean =>
    {
        if (exact >= 0 && !force) return false;

        const picked = row ?? selected;

        if (palette.mode === "values")
        {
            const value = palette.matches[picked];
            if (!value) return false;

            //EVERYTHING UP TO THE HALF-TYPED VALUE STAYS - THE PARAMETERS BEFORE IT WERE ANSWERED ALREADY
            writeInput(`${chatInput.slice(0, palette.start)}${value.value}`);

            return true;
        }

        if (palette.mode !== "menu") return false;

        const entry = palette.entries[picked];
        if (!entry) return false;

        //LEAVE ROOM FOR PARAMETERS RIGHT AWAY - AN ACTION WORD COUNTS AS ONE, SO /server OPENS ITS OWN MENU
        writeInput(`/${entry.name}${entry.args.length > 0 ? " " : ""}`);

        return true;
    };

    //THE LINE IS AS TALL AS WHAT IS IN IT. A textarea HAS NO SIZE OF ITS OWN, SO IT IS MEASURED RATHER
    //THAN GUESSED - THE HEIGHT GOES BACK TO auto FIRST, BECAUSE scrollHeight NEVER SHRINKS BELOW WHATEVER
    //THE ELEMENT IS ALREADY SET TO. THE CEILING IS CSS' (.composer-line), WHICH IS WHERE IT STARTS TO
    //SCROLL INSTEAD OF GROWING: A COMPOSER THAT CAN EAT THE PANE IS NOT A COMPOSER
    useLayoutEffect(() =>
    {
        const line = chatInputRef.current;

        if (!line) return;

        line.style.height = "auto";
        line.style.height = `${line.scrollHeight}px`;
    }, [chatInput, narrow, theater]);

    const handleChatKey = (event: React.KeyboardEvent<HTMLTextAreaElement>) =>
    {
        if (event.key === "Escape")
        {
            if (editTarget && palette.mode === "hidden") stopEditing();
            else if (replyTo && palette.mode === "hidden") setReplyTo(null);
            else setDismissed(true);

            return;
        }

        if (event.key === "Enter")
        {
            //A NEWLINE, WHICH IS THE ONE THING A LINE THIS TALL IS FOR. IT IS THE TERMINAL'S OWN PAIR -
            //Alt+Enter EVERYWHERE, Shift+Enter WHERE IT IS REPORTED - AND IT PUTS THE PALETTE AWAY, SINCE
            //WHAT IS BEING WRITTEN IS NO LONGER THE LINE IT WAS OFFERING TO FINISH.
            //A SOFT KEYBOARD HAS NEITHER OF THOSE KEYS ON IT, SO THERE THE RETURN KEY *IS* THE NEWLINE:
            //THE ONLY WAY TO WRITE A SECOND LINE ON A PHONE IS THE ONE KEY THAT COULD DO IT, AND SENDING
            //IS THE BUTTON BESIDE THE COMPOSER - WHICH IS WHERE EVERY OTHER CHAT APP PUTS IT ANYWAY
            if (event.shiftKey || event.altKey || touchPointer)
            {
                setDismissed(true);

                return;
            }

            //A HIGHLIGHTED PALETTE ROW THE USER HASN'T FULLY TYPED COMPLETES FIRST
            if (active && complete(false))
            {
                event.preventDefault();

                return;
            }

            //A textarea TAKES THE RETURN KEY FOR ITSELF, SO THE SEND IS ASKED FOR HERE RATHER THAN BY THE
            //FORM - WHICH IS ALSO WHAT KEEPS THE COMPOSER FROM POSTING A LINE WITH A STRAY NEWLINE IN IT
            event.preventDefault();
            handleChatSubmit(event);

            return;
        }

        //WITH NO MENU OPEN THE ARROWS BELONG TO WHAT WAS TYPED BEFORE, THE WAY THEY DO IN THE TERMINAL -
        //AND A HALF-WRITTEN MESSAGE LOCKS THE SEARCH TO ITSELF INSTEAD OF BEING WALKED OVER
        if (!active)
        {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;

            //A LINE WITH A NEWLINE IN IT IS SEVERAL LINES, AND THERE THE ARROWS ARE THE ONLY WAY TO WALK
            //BETWEEN THEM - THE TERMINAL'S HISTORY IS OVER A ONE-LINE INPUT AND HAS NOTHING TO SAY HERE
            if (chatInput.includes("\n")) return;

            event.preventDefault();

            const line = event.key === "ArrowUp"
                ? historyUp(inputHistory(), chatInput)
                : historyDown(inputHistory());

            if (line !== null) writeInput(line);

            return;
        }

        if (event.key === "ArrowDown")
        {
            event.preventDefault();
            setSelected((previous) => (previous + 1) % count);
        }
        else if (event.key === "ArrowUp")
        {
            event.preventDefault();
            setSelected((previous) => (previous - 1 + count) % count);
        }
        else if (event.key === "Tab")
        {
            event.preventDefault();
            complete(true);
        }
    };

    const handleChatSubmit = (event: React.FormEvent) =>
    {
        event.preventDefault();
        if (!chatInput.trim()) return;

        //IN A CONVERSATION A PLAIN LINE IS A PRIVATE MESSAGE, AND IT GOES DOWN THE SAME COMMAND PATH
        //TYPING IT OUT WOULD - A LINE THAT ALREADY STARTS WITH / IS A COMMAND WHEREVER IT WAS TYPED,
        //AND THE HISTORY KEEPS WHAT WAS TYPED RATHER THAN WHAT IT TURNED INTO
        const command = chatInput.startsWith("/");

        //A REWORDED LINE REPLACES THE ONE IT CAME FROM
        if (editTarget && !command)
        {
            if (chatInput !== editTarget.text) send(`/edit ${formatMessageId(editTarget.message_id!)} ${chatInput}`);

            stopEditing();
            return;
        }

        send(replyTo?.message_id != null && !command ? `/reply ${formatMessageId(replyTo.message_id)} ${chatInput}` : chatInput);
        pushHistory(inputHistory(), chatInput);

        if (!command) setReplyTo(null);

        setChatInput("");
        signalTyping("");
    };

    const onPaneScroll = () =>
    {
        const node = paneRef.current;
        if (!node) return;

        //GROWTH SINCE THE LAST LOOK IS TAKEN BACK BEFORE ANYTHING READS THE POSITION
        holdAnchor(false);

        pinnedRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 8;

        if (pinnedRef.current) { setUnread(0); readVisibleDirect(); }

        maybePage();
    };


    const channelLabel = currentChannel || "lobby";

    //WHAT THE MIDDLE COLUMN IS: A CHANNEL, OR ONE PERSON
    const columnLabel = dm ? dm.username : channelLabel;
    const columnIcon = dm ? "at" : "hash";

    //WHAT THE PALETTE IS OFFERING
    const paletteTitle = palette.mode === "values"
        ? palette.arg ? `${palette.arg.name.charAt(0)}${palette.arg.name.slice(1).toLowerCase()}` : t("palette.mentions")
        : palette.mode === "menu" ? t("palette.commands") : t("palette.parameters");

    //ONE COMMAND, OR THE SIGNATURE HINT (index null)
    const entryRow = (entry: PaletteEntry, index: number | null, activeArgument: number | null) =>
    {
        const chosen = index !== null && index === selected;
        const described = activeArgument !== null ? entry.args[activeArgument] : undefined;

        return (
            <div
                key={entry.name}
                ref={chosen ? selectedRef : undefined}
                onMouseEnter={index === null ? undefined : () => setSelected(index)}
                onClick={index === null ? undefined : () => { setSelected(index); complete(true, index); chatInputRef.current?.focus(); }}
                className={`flex items-baseline gap-2 rounded-md px-2.5 py-1.5 ${index === null ? "" : "cursor-pointer"} ${chosen ? "bg-selected" : ""}`}
            >

                <span className="text-[13.5px] font-medium text-text">/{entry.name}</span>
                {entry.args.map((arg, position) => (
                    <span
                        key={arg.name}
                        className={`font-mono text-[13px] ${position === activeArgument ? "text-arg-active" : arg.required ? "text-arg-required" : "text-arg-optional"}`}
                    >
                        {formatArg(arg)}
                    </span>
                ))}
                <span className="ml-auto truncate pl-6 text-[12.5px] text-muted">{described?.description ?? entry.description}</span>
            </div>
        );
    };

    //ONE ANSWER A PARAMETER ACCEPTS, WITH ITS COLOR
    const valueRow = (value: VocabularyValue, index: number) =>
    {
        const chosen = index === selected;

        return (
            <div
                key={value.value}
                ref={chosen ? selectedRef : undefined}
                onMouseEnter={() => setSelected(index)}
                onClick={() => { setSelected(index); complete(true, index); chatInputRef.current?.focus(); }}
                className={`flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 ${chosen ? "bg-selected" : ""}`}
            >

                {/* THE TRUE ANSI COLOR */}
                {value.color !== null && (
                    <span
                        className="h-4 w-4 shrink-0 rounded-full ring-1 ring-white/10"
                        style={{ backgroundColor: ANSI_TRUE[value.color] }}
                    />
                )}
                <span className="text-[14px]">{value.value}</span>
            </div>
        );
    };

    //A NAME'S PICTURE, AND THE CARD IT OPENS
    const people: People =
    {
        avatar: (name: string) =>
        {
            const hash = profiles[name]?.avatar;

            return hash ? avatars[hash] : undefined;
        },

        status: (name: string) => profiles[name]?.status.trim() || undefined,

        open: (name: string, anchor: HTMLElement | null) =>
        {
            const closed = closedCardRef.current;

            closedCardRef.current = null;

            //THE SAME NAME AGAIN CLOSES IT
            if (card?.username === name) { setCard(null); return; }
            if (closed?.username === name && performance.now() - closed.at < CARD_TOGGLE) return;

            setCard({ username: name, anchor: anchor?.getBoundingClientRect() ?? null });

            //A CARD IS WORTH A FRESH LOOK
            if (!profilesOff) invoke("request_profiles", { usernames: [name], first: true }).catch(() => {});
        },
    };

    //THE NAME'S OWN COLOR, WHEREVER THE ROSTER HAS IT
    const colorOf = (name: string) =>
    {
        const listed = users.find((user) => user.username === name) ?? offline?.find((user) => user.username === name);

        return messageColor(config, listed?.username_color ?? null);
    };

    //WHO IS WRITING HERE
    const typers = Object.keys(typingUsers).sort();

    //THE TUI'S WORDS, ITS ELLIPSIS LEFT TO THE DOTS
    const typingLine = (dm || typers.length === 0 ? null
        : typers.length === 1 ? t("typing.one", { one: typers[0] })
            : typers.length === 2 ? t("typing.two", { one: typers[0], two: typers[1] })
                : tn("typing.many", typers.length))?.replace(/(…|\.\.\.)$/, "") ?? null;

    //THE WHOLE PANE: RUNS, NOTICES, AND A DIVIDER WHERE THE DAY CHANGES
    const paneNodes = (() =>
    {
        //EACH LINE'S PLACE IN ITS RUN, DECIDED FIRST SO A RUN KNOWS ITS LAST LINE
        let previous: string | null = null;
        let last: number | null = null;
        let day = "";

        const plan = pane.map((entry) =>
        {
            if (entry.entry !== "message")
            {
                previous = null;
                return { grouped: false, day: null as number | null };
            }

            const message = entry.message;
            let mark: number | null = null;

            if (config.show_timestamps && message.timestamp !== null)
            {
                const date = new Date(message.timestamp * 1000).toDateString();

                if (date !== day)
                {
                    day = date;
                    previous = null;
                    mark = message.timestamp;
                }
            }

            if (message.kind !== "user" && message.kind !== "private")
            {
                previous = null;
                return { grouped: false, day: mark };
            }

            //A LONG PAUSE STARTS A NEW RUN
            const author = `${message.kind} ${message.username} ${message.id ?? ""}`;
            const paused = last !== null && message.timestamp !== null && message.timestamp - last > RUN_GAP;
            const grouped = !message.webhook && author === previous && message.reply === null && !paused;

            previous = message.webhook ? null : author;
            if (message.timestamp !== null) last = message.timestamp;

            return { grouped, day: mark };
        });

        const nodes: React.ReactNode[] = [];

        pane.forEach((entry, index) =>
        {
            const step = plan[index];

            if (step.day !== null) nodes.push(renderDay(step.day, `day-${index}`));

            if (entry.entry === "block") { nodes.push(renderBlock(entry.title, entry.rows, index, config)); return; }
            if (entry.entry === "transfer") { nodes.push(renderTransfer(transfers[entry.uid], index)); return; }

            const message = entry.message;

            if (message.kind !== "user" && message.kind !== "private") { nodes.push(renderNotice(message, index)); return; }

            nodes.push(renderChat(message, message.direct ? message.message_id ?? index : index, step.grouped, config, username, dm !== null, entry.picture ?? "absent", pictures,
                lines, people, narrow, voices));
        });

        return nodes;
    })();

    useEffect(() => { applyTheme(theme, customColors); }, [theme, customColors]);

    const editCustomColor = (role: ThemeRole, color: string) =>
    {
        setCustomColors((previous) =>
        {
            const next = { ...previous };
            if (color) next[role] = color;
            else delete next[role];
            return next;
        });
        customWrites.current = customWrites.current
            .then(() => invoke("set_custom_color", { role, color }))
            .then(() => {}, (error: unknown) => setPopupMessage(String(error)));
    };

    //A SWATCH PRESSED
    const pickTheme = (id: string) =>
    {
        setTheme(id);
        invoke("set_theme", { id: id === DEFAULT_THEME ? "" : id }).catch((error) => setPopupMessage(String(error)));
    };

    //THE SERVER'S PICTURE, CUT AND SENT THROUGH /server icon
    const pickIcon = async () =>
    {
        const selected = await open({ multiple: false, filters: [{ name: t("chat.images"), extensions: IMAGE_EXTENSIONS }] });

        if (typeof selected !== "string") return;

        setUploadingIcon(true);
        send(`/server icon ${selected}`);
    };

    //WHAT THE SERVER WE ARE ON LOOKS LIKE
    const iconSrc = serverIcon ? icons[serverIcon] : undefined;

    //THE SETTINGS SHEET, WHICH OWNS THE KEYBOARD WHILE UP
    const settingsBox = settings && (
        <SettingsDialog
            settings={settings}
            settingsRef={settingsRef}
            settingsRowRef={settingsRowRef}
            pickerRowRef={pickerRowRef}
            narrow={narrow}
            onKeyDown={handleSettingsKey}
            setToggle={setToggle}
            setVolume={setVolume}
            setPicked={setPicked}
            activateRow={activateRow}
            commitEdit={commitEdit}
            editSettings={editSettings}
            account={!settings?.server && hasAccount ? (action) => { closeSettings(); send(`/account ${action}`); } : null}
            theme={settings?.server ? null : theme}
            customColors={customColors}
            editCustomColor={editCustomColor}
            pickTheme={pickTheme}
            icon={settings?.server && serverAction("icon")
                ? { name: serverName || "WHY2", src: iconSrc, busy: uploadingIcon, pick: pickIcon, remove: () => send("/server icon") }
                : null}
            colors={!settings?.server && colorChoices.length > 0
                ? { choices: colorChoices, name: ownColors.name, message: ownColors.message, pick: (name, choice) => pickColor(name, choice) }
                : null}
            close={closeSettings}
        />
    );

    //THE LINE AS IT STANDS NOW
    const shownLine = lightbox?.message?.message_id != null
        ? lines.target(lightbox.message.message_id) ?? lightbox.message
        : lightbox?.message ?? null;

    //THE LIGHTBOX'S OWN GESTURES, BOUND ONCE
    const shownImage = shownLine?.image?.source ? shownLine.image : lightbox?.image ?? null;
    const holdPicture = pictureHold.bind({ image: shownImage!, message: null });

    //WHO SENT IT
    const shownAuthor = shownLine ? shownLine.username || username : null;
    const shownAuthorColor = shownLine?.direct?.outgoing ? nameColor(shownLine)
        : (shownLine ? nameColor(shownLine) : undefined) ?? (shownAuthor ? colorOf(shownAuthor) : undefined);
    const shownHearted = shownLine?.hearts.includes(username) ?? false;

    //A BUTTON ON THE CARD
    const cardButton = (icon: string, label: string, act: () => void, className = "") => (
        <button
            type="button"
            title={label}
            aria-label={label}
            onClick={act}
            className={`touch-target flex h-8 w-8 shrink-0 items-center justify-center rounded-app text-white/70 transition-colors hover:bg-white/10 hover:text-white ${className}`}
        >
            <Icon name={icon} className="h-[17px] w-[17px]" />
        </button>
    );

    //A PICTURE WITH THE WINDOW TO ITSELF; A PRESS OUTSIDE PUTS IT AWAY
    const pictureBox = shownImage?.source && createPortal(
        <div
            ref={roomRef}
            role="presentation"
            onMouseDown={(event) =>
            {
                //NOT THE PRESS A GESTURE LEFT BEHIND
                if (pinchedRef.current || pannedRef.current) return;
                if (event.button === 0) closeLightbox();
            }}
            onTouchStart={(event) =>
            {
                //A NEW GESTURE
                pinchedRef.current = event.touches.length > 1;
                pannedRef.current = false;

                onPinchStart(event);
                onPanStart(event);
            }}
            onTouchMove={(event) =>
            {
                onPinchMove(event);
                onPanMove(event);
            }}
            onTouchEnd={(event) =>
            {
                onPinchEnd(event);
                onPanEnd();
            }}
            className={`lightbox-room fixed inset-0 z-[60] overflow-hidden ${lightboxShut ? "shut" : ""}`}
        >

            <div className="safe-top safe-bottom relative flex h-full w-full items-center justify-center">
                {/* THE ZOOM TAKES THE WHOLE CARD */}
                <div
                    ref={zoomRef}
                    className="lightbox-zoom"
                    style={zoom ? { transform: `scale(${zoom.scale})`, transformOrigin: `${zoom.x}% ${zoom.y}%` } : undefined}
                >
                    <div ref={lightboxCardRef} className="lightbox-card" onMouseDown={(event) => event.stopPropagation()}>
                        <div className="lightbox-strip flex items-center gap-2.5 py-2 pl-3 pr-2">
                            {shownLine?.webhook ? <Icon name="link" className="h-[30px] w-[30px] shrink-0 p-1 text-white/70" /> : shownAuthor !== null && (
                                <Avatar
                                    name={shownAuthor}
                                    color={shownAuthorColor}
                                    size={30}
                                    src={people.avatar(shownAuthor)}
                                />
                            )}

                            <div className="min-w-0 flex-1 leading-tight">
                                <div className="truncate text-[13.5px] font-semibold text-white">{shownAuthor ?? shownImage.filename}</div>

                                <div className="truncate text-[11.5px] text-white/50">
                                    {[
                                        shownLine?.webhook ? t("chat.webhook") : null,
                                        shownLine?.timestamp != null ? sentAt(shownLine.timestamp) : null,
                                        shownImage.width > 0 ? `${shownImage.width}×${shownImage.height}` : null,
                                    ].filter(Boolean).join(" · ")}
                                </div>
                            </div>

                            {cardButton("close", t("window.close"), closeLightbox)}
                        </div>

                        <div className="lightbox-frame">
                            {/* CLICK OR TWO TAPS ZOOM, A HOLD IS THE MENU, TWO FINGERS PINCH */}
                            <img
                                src={shownImage.source}
                                alt={shownImage.filename}
                                draggable={false}
                                onContextMenu={holdPicture.onContextMenu}
                                onClick={(event) => { if (!pictureHold.held()) zoomPicture(event); }}
                                onTouchStart={(event) =>
                                {
                                    //TWO FINGERS ARE NEVER A HOLD
                                    if (event.touches.length > 1) holdPicture.onTouchEnd();
                                    else holdPicture.onTouchStart(event);
                                }}
                                onTouchMove={() => holdPicture.onTouchMove()}
                                onTouchEnd={() => holdPicture.onTouchEnd()}
                                className={`lightbox-picture object-contain ${zoom ? "cursor-zoom-out" : "cursor-zoom-in"}`}
                            />
                        </div>

                        <div className="lightbox-strip flex items-center gap-1 py-1.5 pl-3 pr-2">
                            <span className="min-w-0 flex-1 truncate text-[12px] text-white/55" title={shownImage.filename}>{shownImage.filename}</span>

                            {!touchPointer && cardButton(zoom ? "zoom_out" : "zoom_in", t(zoom ? "menu.zoom_out" : "menu.zoom_in"),
                                () => setZoom(zoom ? null : { scale: ZOOM, x: 50, y: 50 }))}

                            {reactable(shownLine) && cardButton("heart", t(shownHearted ? "menu.unheart" : "menu.heart"),
                                () => heartMessage(shownLine!.message_id!), shownHearted ? "lightbox-hearted" : "")}

                            {actions.copy && cardButton("copy", t("menu.copy_image"), () => copyPicture(shownImage))}
                            {cardButton("download", t("menu.save_image"), () => void savePicture(shownImage))}
                        </div>
                    </div>
                </div>
            </div>
        </div>,
        document.body,
    );

    //A PICTURE'S MENU, FROM THE PANE OR THE LIGHTBOX
    const pictureMenu = pictureHold.menu && (
        <PictureMenu
            at={pictureHold.menu}
            copy={actions.copy ? copyPicture : null}
            save={savePicture}
            heart={reactable(pictureHold.menu.value.message) ? heartMessage : null}
            reply={reactable(pictureHold.menu.value.message) ? replyMessage : null}
            hearted={pictureHold.menu.value.message?.hearts.includes(username) ?? false}
            pin={pinnable(pictureHold.menu.value.message) ? pinMessage : null}
            remove={deletable(pictureHold.menu.value.message) ? deleteMessage : null}
            close={pictureHold.close}
        />
    );

    //A LINE'S MENU
    const screenMenu = screenHold.menu && watching && (
        <ScreenMenu at={screenHold.menu} muted={screenMuted} send={send} close={screenHold.close} />
    );

    const messageMenu = lineHold.menu && (
        <MessageMenu
            at={lineHold.menu}
            copy={copyMessage}
            heart={reactable(lineHold.menu.value) ? heartMessage : null}
            reply={reactable(lineHold.menu.value) ? replyMessage : null}
            hearted={lineHold.menu.value.hearts.includes(username)}
            edit={editable(lineHold.menu.value) ? editMessage : null}
            pin={pinnable(lineHold.menu.value) ? pinMessage : null}
            remove={deletable(lineHold.menu.value) ? deleteMessage : null}
            close={lineHold.close}
        />
    );

    //A PINNED ROW'S MENU: THE LINE IS STORED AND IN THE LOBBY WHATEVER PANE IS BEHIND THE WINDOW, SO ITS
    //ACTIONS DO NOT ASK ABOUT THE ONE IN FRONT - AND REPLY AND EDIT PUT THE WINDOW AWAY, SINCE THEY NEED
    //THE COMPOSER UNDER IT
    const pinsMenu = pinsHold.menu && (
        <MessageMenu
            at={pinsHold.menu}
            copy={copyMessage}
            heart={heartMessage}
            reply={(message) => { closePins(); replyMessage(message); }}
            hearted={pinsHold.menu.value.hearts.includes(username)}
            edit={pinsHold.menu.value.username === username && !pinsHold.menu.value.image && !pinsHold.menu.value.voice
                ? (message) => { closePins(); editMessage(message); }
                : null}
            pin={hasPin ? pinMessage : null}
            remove={storedDeletable(pinsHold.menu.value) ? deleteMessage : null}
            close={pinsHold.close}
        />
    );

    //AND ITS HEART CHIP'S
    const heartsLine = heartsHold.menu && heartsHold.menu.value.message_id !== null
        ? lines.target(heartsHold.menu.value.message_id) ?? heartsHold.menu.value
        : heartsHold.menu?.value;

    const heartsMenu = heartsHold.menu && heartsLine && heartsLine.hearts.length > 0 && (
        <HeartsMenu
            at={{ ...heartsHold.menu, value: heartsLine }}
            username={username}
            people={people}
            color={colorOf}
            heart={reactable(heartsLine) ? heartMessage : null}
            close={heartsHold.close}
        />
    );

    //THE CARD A NAME OPENED
    const cardUser = card ? users.find((user) => user.username === card.username) ?? null : null;
    const cardOwn = card !== null && card.username === username;

    //THEIR ROLE, ROSTER FIRST
    const cardRole = card && (cardOwn ? role
        : cardUser?.role ?? offline?.find((user) => user.username === card.username)?.role ?? profiles[card.username]?.role ?? null);

    const profileCard = card && (
        <ProfileCard
            username={card.username}
            profile={profiles[card.username] ?? null}
            loading={!profilesOff}
            avatar={people.avatar(card.username)}
            color={colorOf(card.username)}
            online={cardUser}
            own={cardOwn}
            role={cardRole}
            config={config}
            anchor={card.anchor}
            narrow={narrow}
            message={!cardOwn
                ? () => { setCard(null); setDrawer(null); showDirect({ username: card.username }); }
                : null}
            edit={cardOwn && (!profilesOff || hasAccount) ? () => { setCard(null); setDrawer(null); setEditing(true); } : null}
            close={() =>
            {
                closedCardRef.current = { username: card.username, at: performance.now() };
                setCard(null);
            }}
        />
    );

    //A NEW PICTURE IS CUT AND UPLOADED AT ONCE
    const pickAvatar = async () =>
    {
        const selected = await open({ multiple: false, filters: [{ name: t("chat.images"), extensions: IMAGE_EXTENSIONS }] });

        if (typeof selected !== "string") return;

        setUploadingAvatar(true);

        invoke("set_avatar", { path: selected }).catch((error: unknown) =>
        {
            setUploadingAvatar(false);
            setPopupMessage(String(error));
        });
    };

    const saveProfile = (fields: ProfileFields) =>
        invoke("save_profile", { profile: { username: usernameRef.current, avatar: null, ...fields } })
            .catch((error: unknown) => { setPopupMessage(String(error)); throw error; });

    const changePassword = (current: string, password: string) => new Promise<void>((resolve, reject) =>
    {
        if (passwordPending.current)
        {
            reject(new Error(t("login.waiting")));
            return;
        }

        const pending = { password, resolve, reject };
        passwordPending.current = pending;
        invoke("account_request", { action: "passwd", password: current, newPassword: password }).catch((error: unknown) =>
        {
            if (passwordPending.current !== pending) return;
            passwordPending.current = null;
            reject(new Error(String(error) || t("acct.send_failed")));
        });
    });

    const renameAccount = (name: string) => new Promise<void>((resolve, reject) =>
    {
        if (renamePending.current)
        {
            reject(new Error(t("login.waiting")));
            return;
        }

        const pending = { resolve, reject };
        renamePending.current = pending;
        invoke("account_request", { action: "rename", password: "", username: name }).catch((error: unknown) =>
        {
            if (renamePending.current !== pending) return;
            renamePending.current = null;
            reject(new Error(String(error) || t("acct.send_failed")));
        });
    });

    //ASKED ONCE, WHEN THE EDITOR OR OUR SETTINGS FIRST OPEN
    const ownSettings = settings !== null && !settings.server;

    useEffect(() =>
    {
        if (!(editing || ownSettings) || colorChoices.length > 0) return;

        invoke<VocabularyValue[]>("get_vocabulary", { values: "colors", typed: "" }).then(setColorChoices).catch(console.error);
    }, [editing, ownSettings]);

    //SET A COLOR ON THE SERVER
    const pickColor = (name: boolean, choice: VocabularyValue) =>
    {
        send(`/${name ? "ucolor" : "color"} ${choice.value}`);

        setOwnColors((previous) => (name ? { ...previous, name: choice.color } : { ...previous, message: choice.color }));

        if (name) setUsers((previous) => previous.map((user) => user.username === username ? { ...user, username_color: choice.color } : user));
    };

    const closeEditor = () =>
    {
        setEditing(false);

        if (!narrow) chatInputRef.current?.focus();
    };

    const profileEditor = editing && (
        <ProfileEditor
            username={username}
            profile={profiles[username] ?? null}
            avatar={people.avatar(username)}
            color={colorOf(username)}
            colors={colorChoices}
            nameColor={ownColors.name}
            messageColor={ownColors.message}
            pickColor={pickColor}
            uploading={uploadingAvatar}
            narrow={narrow}
            save={profilesOff ? null : saveProfile}
            rename={hasAccount ? renameAccount : null}
            changePassword={hasAccount ? changePassword : null}
            pickAvatar={pickAvatar}
            dropAvatar={() => { invoke("set_avatar", { path: null }).catch((error: unknown) => setPopupMessage(String(error))); }}
            close={closeEditor}
        />
    );

    //WHAT IS ON THE SERVER, AS A SHEET
    const filesBox = files && (
        <FilesBox
            files={files}
            filter={filter}
            setFilter={setFilter}
            config={config}
            filesRef={filesRef}
            narrow={narrow}
            send={send}
            refresh={() => send("/files")}
            close={closeFiles}
        />
    );

    //WHAT IS PINNED, AS A WINDOW OF ITS OWN - A ROW GOES TO THE LINE, AND A HOLD OPENS ITS MENU
    const pinsBox = pins && (
        <PinsBox
            pins={pins}
            config={config}
            pinsRef={pinsRef}
            narrow={narrow}
            send={send}
            jump={jumpToMessage}
            hold={pinsHold.bind}
            held={pinsHold.held}
            close={closePins}
        />
    );

    //SCREENS, BOTH WAYS ROUND
    const screensBox = screensOpen && (
        <ScreensBox
            sharers={sharers}
            monitors={monitors}
            watching={watching}
            username={username}
            screen={screen}
            narrow={narrow}
            sound={shareSound}
            setSound={setShareSound}
            send={send}
            askScreens={askScreens}
            close={() => setScreensOpen(false)}
        />
    );

    const accountBox = account && (
        <AccountDialog
            key={`${account.action}:${account.round}`}
            box={account}
            cardRef={accountRef}
            narrow={narrow}
            submit={submitAccount}
            close={closeAccount}
        />
    );

    //THE ADD FORM OVER A SESSION
    const addBox = addOpen && (
        <AddServerDialog
            form={form}
            setForm={setForm}
            connecting={connecting}
            errorMsg={errorMsg}
            cardRef={addRef}
            narrow={narrow}
            onSubmit={handleSubmit}
            close={closeAdd}
        />
    );

    //THE SERVER WE ARE ON, AND THE WAY TO THE OTHERS
    const switcher = (
        <ServerSwitcher
            servers={servers}
            active={dialing?.id ?? null}
            connecting={connecting}
            serverName={serverName}
            address={address}
            icon={iconSrc}
            icons={icons}
            onPick={pickServer}
            onAdd={openAdd}
            onForget={forgetServer}
        />
    );

    const loginScreen = !connected && !tofu && (
        <LoginScreen
            uiState={uiState}
            mode={mode}
            servers={servers}
            icons={icons}
            target={dialing}
            form={form}
            setForm={setForm}
            value={inputValue}
            setValue={setInputValue}
            connecting={connecting}
            retrying={retrying}
            errorMsg={errorMsg}
            hint={hint}
            registering={registering}
            inputRef={loginInputRef}
            narrow={narrow}
            onSubmit={handleSubmit}
            onPick={pickServer}
            onAdd={openAdd}
            onForget={forgetServer}
            onCancel={() => setAdding(false)}
        />
    );

    //THE IDENTITY CHECK, OVER EVERYTHING
    const tofuBox = tofu && (
        <TofuDialog tofu={tofu} typed={tofuTyped} setTyped={setTofuTyped} answer={answerTofu} />
    );

    //ONE OF THE CHANNEL HEADER'S ACTIONS
    const headerAction = (icon: string, label: string, onClick: () => void, state: "on" | "live" | null) => (
        <button
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={state !== null}
            onClick={onClick}
            className={`touch-target flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${state === "live"
                ? "bg-online/12 text-online"
                : state === "on" ? "bg-active text-text" : "text-muted hover:bg-hover hover:text-text"}`}
        >
            <Icon name={icon} className="h-[18px] w-[18px]" />
        </button>
    );

    //THE LINE THE COMPOSER IS ABOUT TO REWORD OR ANSWER
    const contextBar = (icon: string, title: React.ReactNode, text: string, cancel: () => void, label: string) => (
        <div className="flex items-center gap-2.5 border-b border-border px-3 py-2 text-[13px]">
            <Icon name={icon} className="h-4 w-4 shrink-0 text-faint" />
            <span className="shrink-0 font-medium">{title}</span>
            <span className="min-w-0 flex-1 truncate text-muted">{text}</span>
            <button
                type="button"
                title={label}
                aria-label={label}
                onClick={cancel}
                className="touch-target flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
            >
                <Icon name="close" className="h-3.5 w-3.5" />
            </button>
        </div>
    );

    //WHAT THE HEADER SAYS UNDER THE NAME
    const subtitle = typingLine ?? (dm
        ? users.some((user) => user.username === dm.username) ? t("chat.online") : t("chat.offline")
        : tn("chat.online_count", users.length));

    const shell = (
        <main
            //A PRESS OUTSIDE THE COMPOSER PUTS THE PALETTE AWAY
            onMouseDown={() => setDismissed(true)}
            onTouchStart={onSwipeStart}
            onTouchMove={onSwipeMove}
            onTouchEnd={onSwipeEnd}
            onTouchCancel={onSwipeCancel}

            //h-dvh FOLLOWS THE SOFT KEYBOARD; THE INSETS ARE PAID ONCE HERE
            className={`safe-top safe-bottom relative flex overflow-hidden bg-chat text-[15px] text-text ${chrome === "none" ? "h-dvh w-screen" : "min-h-0 w-full flex-1"}`}

            //WHERE THE PAGE STARTS, FOR THE fixed DRAWERS
            style={{ "--chrome-top": chrome === "none" ? "0px" : "var(--titlebar)" } as React.CSSProperties}
        >
            {connected && (
                <>
                    {/* THE SHEET UNDER A DRAWER, ALWAYS MOUNTED SO A DRAG CAN DARKEN IT */}
                    {narrow && !theater && (
                        <div
                            ref={scrimEl}
                            onMouseDown={() => setDrawer(null)}
                            className={`scrim fixed inset-x-0 bottom-0 top-[var(--chrome-top)] z-30 bg-black/55 ${drawer === null ? "pointer-events-none opacity-0" : "opacity-100"}`}
                        />
                    )}

                    <Sidebar
                        role={role}
                        username={username}
                        users={users}
                        channels={channels}
                        currentChannel={currentChannel}
                        directs={directs}
                        openDm={openDm}
                        voice={voice}
                        screen={screen}
                        creating={creating}
                        setCreating={setCreating}
                        canServerSettings={canServerSettings}
                        hasVoice={hasVoice}
                        narrow={narrow}
                        drawer={drawer}
                        theater={theater}
                        setDrawer={setDrawer}
                        send={send}
                        setSpeaker={setSpeaker}
                        showDirect={showDirect}
                        closeDirect={closeDirect}
                        openScreens={openScreens}
                        switcher={switcher}
                        people={people}
                        panelRef={leftPanel}
                    />

                    {/* THE CONVERSATION */}
                    <section className="flex min-w-0 flex-1 flex-col bg-chat">
                        <header className={`h-14 shrink-0 items-center gap-2 ${narrow ? "px-2" : "px-4"} ${theater ? "hidden" : "flex"}`}>
                            {narrow && (
                                <IconButton icon="menu" label={t("sidebar.channels")} onClick={() => setDrawer("left")} />
                            )}

                            {/* WITH A SCREEN UP, THE HEAD IS THE CHOICE OF WHICH TO LOOK AT */}
                            {watching ? (
                                <div className="flex min-w-0 items-center gap-0.5 rounded-lg bg-active p-0.5">
                                    {([["chat", columnIcon, columnLabel], ["screen", "monitor", watching]] as const).map(([which, icon, label]) => (
                                        <button
                                            key={which}
                                            type="button"
                                            onClick={() => setView(which)}
                                            className={`flex min-w-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] transition-colors ${view === which
                                                ? "bg-overlay text-text shadow-sm"
                                                : "text-muted hover:text-text"}`}
                                        >
                                            <Icon name={icon} className={`h-4 w-4 shrink-0 ${which === "screen" ? "text-online" : ""}`} />
                                            <span className="max-w-[14ch] truncate">{label}</span>
                                        </button>
                                    ))}
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={(event) => (dm ? people.open(dm.username, event.currentTarget) : undefined)}
                                    className={`flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left ${dm ? "hover:bg-hover" : "cursor-default"}`}
                                >
                                    {dm
                                        ? <Avatar name={dm.username} color={colorOf(dm.username)} size={20} src={people.avatar(dm.username)} />
                                        : <span className="text-[16px] leading-none text-faint">#</span>}

                                    <span className="truncate text-[14px] font-medium">{columnLabel}</span>

                                    <span className={`flex min-w-0 items-center gap-1.5 truncate pl-1 text-[13px] ${typingLine ? "text-muted" : "text-faint"}`}>
                                        {typingLine && <span className="typing-dots shrink-0"><span /><span /><span /></span>}
                                        <span className="truncate">{subtitle}</span>
                                    </span>
                                </button>
                            )}

                            <div className="ml-auto flex items-center gap-0.5">
                                {hasVoice && headerAction("headset", voice.enabled ? t("chat.leave_call") : t("chat.join_call"), () => send("/voice"), voice.enabled ? "live" : null)}
                                {hasScreens && headerAction("monitor", t("screens.title"), openScreens, screen.sharing ? "live" : screensOpen ? "on" : null)}
                                {headerAction("folder", t("files.title"), () => (filesOpen ? closeFiles() : send("/files")), filesOpen ? "on" : null)}
                                {hasPins && headerAction("pin", t("chat.pins"), () => (pinsOpen ? closePins() : send("/pins")), pinsOpen ? "on" : null)}

                                {/* A COLUMN WHEN WIDE, A DRAWER WHEN NARROW */}
                                {headerAction("users", t("chat.members"), () => (narrow
                                    ? setDrawer((previous) => (previous === "right" ? null : "right"))
                                    : setMembers((previous) => !previous)), (narrow ? drawer === "right" : members) ? "on" : null)}
                            </div>
                        </header>

                        {/* SOMEBODY'S SCREEN, HIDDEN AND NEVER UNMOUNTED WHILE WATCHED */}
                        <div className={`min-h-0 flex-1 flex-col bg-black ${watching && view === "screen" ? "flex" : "hidden"}`}>
                            <div {...screenHold.bind(null)} className="relative min-h-0 flex-1">
                                <canvas ref={canvasRef} className="absolute inset-0 h-full w-full object-contain" />

                                {viewerError && (
                                    <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-error">
                                        {viewerError}
                                    </div>
                                )}
                            </div>

                            <div className="flex h-11 shrink-0 items-center gap-3 border-t border-border bg-deep px-3">
                                <button
                                    type="button"
                                    title={t("chat.back")}
                                    onClick={() => setView("chat")}
                                    className="flex shrink-0 items-center gap-1.5 rounded-app px-2 py-1 text-[13px] text-muted transition-colors hover:bg-hover hover:text-text"
                                >
                                    <Icon name="chevron" className="h-4 w-4 rotate-90" />
                                    <span className="max-w-[14ch] truncate">{columnLabel}</span>
                                </button>

                                <span className="h-4 w-px shrink-0 bg-border" />

                                <span className="pulse h-1.5 w-1.5 shrink-0 rounded-full bg-online" />

                                <span className="min-w-0 truncate text-[13px] text-muted">
                                    {around("chat.screen_of", "username").map((part, at) => (part === null
                                        ? <span key={at} className="font-semibold text-text">{watching}</span>
                                        : <span key={at}>{part}</span>))}
                                </span>

                                {screenMuted && (
                                    <span title={t("chat.screen_muted")} className="shrink-0 text-muted">
                                        <Icon name="speaker_off" className="h-4 w-4" />
                                    </span>
                                )}

                                {decoding && (
                                    <span
                                        title={decoding === "webview" ? t("chat.decode_webview") : t("chat.decode_bridge")}
                                        className="shrink-0 rounded-full bg-active px-2 py-0.5 text-[10.5px] font-medium uppercase text-muted"
                                    >
                                        {decoding === "webview" ? "h.264" : "jpeg"}
                                    </span>
                                )}

                                <button type="button" onClick={() => send("/deattach")} className="btn btn-danger armed ml-auto py-1.5">
                                    {t("chat.stop_watching")}
                                </button>
                            </div>
                        </div>

                        <div className={`relative min-h-0 flex-1 flex-col ${watching && view === "screen" ? "hidden" : "flex"}`}>
                            <div ref={paneRef} onScroll={onPaneScroll} className="scroller relative [overflow-anchor:none] min-h-0 flex-1 pb-3">
                                <div ref={watchContent} className={`transcript mx-auto max-w-[820px] ${narrow ? "compact px-1" : "px-6"}`}>
                                    {/* THE PAGE'S TITLE */}
                                    <div className={`pb-4 ${narrow ? "px-3 pt-8" : "px-3 pt-14"}`}>
                                        {dm
                                            ? <Avatar name={dm.username} color={colorOf(dm.username)} size={56} src={people.avatar(dm.username)} />
                                            : <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-raised text-[28px] text-faint">#</span>}
                                        <h1 className="mt-4 truncate text-[32px] font-bold leading-tight tracking-[-0.02em]">{columnLabel}</h1>
                                    </div>

                                    {paneNodes}
                                </div>
                            </div>

                            {/* THE WAY BACK DOWN */}
                            {unread > 0 && (
                                <button
                                    type="button"
                                    onClick={() =>
                                    {
                                        const node = paneRef.current;
                                        if (node) node.scrollTop = node.scrollHeight;

                                        pinnedRef.current = true;
                                        setUnread(0);
                                        readVisibleDirect();
                                    }}
                                    title={t("pane.unread", { count: unread })}
                                    className="absolute bottom-4 right-6 flex h-10 w-10 items-center justify-center rounded-full border border-border-strong bg-overlay text-text shadow-[0_8px_24px_-8px_rgba(0,0,0,0.4)]"
                                >
                                    <Icon name="arrow_down" className="h-5 w-5" />
                                    <span className="absolute -top-1.5 left-1/2 flex h-[18px] min-w-[18px] -translate-x-1/2 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-semibold text-white">{unread}</span>
                                </button>
                            )}
                        </div>

                        <div
                            className={`relative shrink-0 ${narrow ? "px-2 pb-2 pt-1" : "px-6 pb-5 pt-1"} ${theater ? "hidden" : ""}`}
                            onMouseDown={(event) => event.stopPropagation()}
                        >
                            <div className={`relative mx-auto max-w-[820px] ${narrow ? "" : "px-3"}`}>
                                {/* PREVIEW AND PALETTE NEVER WANT THE SPACE AT ONCE */}
                                {palette.mode === "hidden" && previewing && (
                                    <MarkupPreview text={chatInput} config={config} />
                                )}

                                {palette.mode !== "hidden" && (
                                    <div className="absolute inset-x-0 bottom-full z-20 mb-2 overflow-hidden rounded-xl border border-border-strong bg-overlay shadow-[0_16px_48px_-12px_rgba(0,0,0,0.45)]">
                                        <div className="label px-3 pb-1 pt-2.5">{paletteTitle}</div>

                                        <div className="scroller px-1 pb-1" style={{ maxHeight: `${PALETTE_ROWS * 2.2}rem` }}>
                                            {palette.mode === "menu" && palette.entries.map((entry, index) => entryRow(entry, index, null))}
                                            {palette.mode === "signature" && entryRow(palette.entry, null, palette.active)}
                                            {palette.mode === "values" && palette.matches.map(valueRow)}
                                        </div>
                                    </div>
                                )}

                                <form
                                    onSubmit={handleChatSubmit}
                                    className="overflow-hidden rounded-xl border border-border-strong bg-raised shadow-[0_4px_20px_-10px_rgba(0,0,0,0.35)] transition-colors focus-within:border-muted/50"
                                >
                                    {editTarget && contextBar("pencil", t("chat.editing"), editTarget.text.split("\n")[0], stopEditing, t("chat.cancel_edit"))}

                                    {replyTo && contextBar("reply", (
                                        <span style={{ color: nameColor(replyTo) }}>{replyTo.username}{replyTo.webhook && ` (${t("chat.webhook")})`}</span>
                                    ), replyTo.image ? t("chat.picture") : replyTo.voice ? t("chat.voice_message") : replyTo.text.split("\n")[0],
                                        () => setReplyTo(null), t("chat.cancel_reply"))}

                                    {recording !== null && (
                                        <div className="px-4 pb-1 pt-3 text-[15px] leading-6 tabular-nums text-error">
                                            {t("voice_message.recording", { duration: clock(recording) })}
                                        </div>
                                    )}

                                    <textarea
                                        ref={chatInputRef}
                                        id="chat-input"
                                        rows={1}
                                        value={chatInput}
                                        onChange={(event) => writeInput(event.currentTarget.value)}
                                        onKeyDown={handleChatKey}
                                        placeholder={t("chat.placeholder", { target: dm ? dm.username : `#${channelLabel}` })}
                                        className={`composer-line block w-full bg-transparent px-4 pb-1 pt-3 text-[15px] outline-none placeholder:text-faint ${recording !== null ? "hidden" : ""}`}

                                        //THE KEYBOARD OPENS ON A TAP, AND RETURN IS A NEWLINE THERE
                                        autoFocus={!narrow}
                                        enterKeyHint={touchPointer ? "enter" : "send"}
                                        autoCapitalize="sentences"
                                        autoCorrect="off"
                                        spellCheck={false}
                                    />

                                    <div className="flex items-center gap-0.5 px-2 pb-2">
                                        {recording !== null
                                            ? <IconButton icon="trash" label={t("chat.discard")} onClick={discardRecording} />
                                            : (
                                                <>
                                                    <IconButton icon="paperclip" label={t("chat.attach")} onClick={() => uploadFile(false, openDm)} />
                                                    <IconButton icon="image" label={t("chat.send_media")} onClick={() => uploadFile(true, openDm)} />
                                                </>
                                            )}

                                        {/* HELD TO TALK, OR TAPPED */}
                                        {hasRecord && (
                                            <button
                                                ref={holdRecord}
                                                type="button"
                                                title={t("chat.record")}
                                                aria-label={t("chat.record")}
                                                onPointerDown={(event) =>
                                                {
                                                    if (event.button !== 0) return;

                                                    event.preventDefault();
                                                    event.currentTarget.setPointerCapture(event.pointerId);

                                                    pressRecord();
                                                }}
                                                onPointerUp={releaseRecord}
                                                onPointerCancel={cancelRecord}
                                                onContextMenu={(event) => event.preventDefault()}
                                                className={`touch-target flex h-8 w-8 shrink-0 touch-none select-none [-webkit-touch-callout:none] items-center justify-center rounded-lg transition-colors ${recording !== null
                                                    ? "bg-error/15 text-error"
                                                    : "text-muted hover:bg-hover hover:text-text"}`}
                                            >
                                                <Icon name="mic" className="h-[18px] w-[18px]" />
                                            </button>
                                        )}

                                        <button
                                            type={recording !== null ? "button" : "submit"}
                                            onClick={recording !== null ? () => send("/record") : undefined}
                                            title={t("chat.send")}
                                            aria-label={t("chat.send")}
                                            disabled={recording === null && !chatInput.trim()}
                                            className="touch-target ml-auto flex h-8 w-8 items-center justify-center rounded-lg bg-text text-chat transition hover:opacity-90 disabled:cursor-default disabled:bg-active disabled:text-faint"
                                        >
                                            <Icon name="arrow_down" className="h-4 w-4 rotate-180" />
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    </section>

                    {/* EVERYBODY ON THE SERVER */}
                    {(narrow ? !theater : members && !theater) && (
                        <MemberColumn
                            users={users}
                            offline={offline}
                            directUnread={directUnread}
                            username={username}
                            config={config}
                            narrow={narrow}
                            drawer={drawer}
                            people={people}
                            panelRef={rightPanel}
                            moderation={moderation}
                            message={(user) => { setCard(null); setDrawer(null); showDirect(user); }}
                            send={send}
                        />
                    )}
                </>
            )}

            {/* WHAT THE SERVER SAID IN PASSING, OVER EVERYTHING */}
            {popupMessage && (
                <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-[80] flex justify-center">
                    <div className="mt-4 max-w-[80vw] rounded-lg border border-border-strong bg-overlay px-3.5 py-2 text-[13.5px] text-text shadow-[0_14px_40px_-14px_rgba(0,0,0,0.5)]">
                        {popupMessage}
                    </div>
                </div>
            )}

            {uploadChoice && <Overlay narrow={narrow} width={440} label={t("chat.attach")} cardRef={uploadChoiceRef} close={() => setUploadChoice(null)}>
                <PanelHeader title={t("chat.attach")} close={() => setUploadChoice(null)} />
                <div className="px-6 pb-6">
                    <p className="mb-3 break-all text-sm font-medium">{uploadChoice.path.split(/[\\/]/).pop()}</p>
                    <p className="mb-5 text-sm text-muted">{t("upload.persistence_prompt")}</p>
                    <div className="flex gap-3">
                        {[true, false].map((persistent) => <button key={String(persistent)} type="button" autoFocus={persistent} className="btn btn-accent flex-1" onClick={() => {
                            const { path, destination } = uploadChoice;
                            setUploadChoice(null);
                            invoke("upload_file_from_path", { path, persistent, destination }).catch((error: unknown) => setPopupMessage(String(error)));
                        }}>{t(persistent ? "upload.persistent" : "upload.temporary")}</button>)}
                    </div>
                </div>
            </Overlay>}
            {pictureBox}
            {profileCard}
            {profileEditor}
            {pictureMenu}
            {messageMenu}
            {pinsMenu}
            {screenMenu}
            {heartsMenu}
            {settingsBox}
            {filesBox}
            {pinsBox}
            {screensBox}
            {addBox}
            {accountBox}
            {loginScreen}
            {tofuBox}
        </main>
    );

    //THE FRAME, WHERE IT IS OURS TO DRAW
    return chrome === "none" ? shell : (
        <div className="flex h-dvh w-screen flex-col overflow-hidden bg-deep">
            <TitleBar chrome={chrome} />
            {shell}
        </div>
    );
}

export default App;
