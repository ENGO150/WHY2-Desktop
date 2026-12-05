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

//STROKED 24x24 PATHS
export const ICONS: Record<string, string[]> =
{
    hash: ["M4 9h16", "M4 15h16", "M10 3 8 21", "M16 3 14 21"],
    mic: ["M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v3"],
    mic_off: ["M3 3l18 18", "M9 9.5V12a3 3 0 0 0 5.1 2.1", "M15 10.5V5a3 3 0 0 0-5.9-.7", "M19 10v2a7 7 0 0 1-10.9 5.8", "M12 19v3"],
    headset: ["M4 14v-2a8 8 0 0 1 16 0v2", "M4 14h3v6H5.5A1.5 1.5 0 0 1 4 18.5V14z", "M20 14h-3v6h1.5a1.5 1.5 0 0 0 1.5-1.5V14z"],
    hangup: ["M3 3l18 18", "M4 14v-2a8 8 0 0 1 12.5-6.6", "M20 11v3", "M4 14h3v6H5.5A1.5 1.5 0 0 1 4 18.5V14z"],
    gear: ["M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-2.9-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.1-2.9H3a2 2 0 1 1 0-4h.2A1.7 1.7 0 0 0 4.3 7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.1V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 2.9 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.1 2.9H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1z"],
    plus: ["M12 5v14", "M5 12h14"],
    folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"],
    user: ["M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2", "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"],
    users: ["M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M22 21v-2a4 4 0 0 0-3-3.9", "M16 3.1a4 4 0 0 1 0 7.8"],
    send: ["M22 2 11 13", "M22 2l-7 20-4-9-9-4 20-7z"],
    logout: ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "M16 17l5-5-5-5", "M21 12H9"],
    close: ["M18 6 6 18", "M6 6l12 12"],
    copy: ["M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z", "M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"],
    download: ["M12 3v12", "M7 11l5 5 5-5", "M4 20h16"],
    upload: ["M12 16V4", "M7 8l5-5 5 5", "M4 20h16"],
    pencil: ["M4 20h4L19 9l-4-4L4 16v4z", "M13.5 6.5l4 4"],
    link: ["M10 13.5a4 4 0 0 0 5.7 0l3.5-3.5a4 4 0 0 0-5.7-5.7l-2 2", "M14 10.5a4 4 0 0 0-5.7 0L4.8 14a4 4 0 0 0 5.7 5.7l2-2"],
    globe: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M3 12h18", "M12 3a14 14 0 0 1 0 18", "M12 3a14 14 0 0 0 0 18"],
    trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"],
    chevron: ["M6 9l6 6 6-6"],
    ban: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M5.6 5.6l12.8 12.8"],
    shield: ["M12 3l8 3v6c0 5-3.4 8.4-8 9-4.6-.6-8-4-8-9V6l8-3z"],
    alert: ["M12 3 3 19h18L12 3z", "M12 9v4", "M12 16.5h.01"],
    lock: ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4"],
    arrow_down: ["M12 5v14", "M6 13l6 6 6-6"],
    speaker: ["M11 5 6 9H3v6h3l5 4V5z", "M15.5 9.5a3.5 3.5 0 0 1 0 5", "M18.5 6.5a7.5 7.5 0 0 1 0 11"],
    earpiece: ["M6 3h3l1.5 4-2 1.5a11 11 0 0 0 5 5L15 11.5l4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z"],
    speaker_off: ["M11 5 6 9H3v6h3l5 4V5z", "M17 9.5l4 5", "M21 9.5l-4 5"],
    check: ["M20 6 9 17l-5-5"],
    info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 8h.01", "M11.25 12h.75v4.5h.75"],
    file: ["M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9l-6-6z", "M13 3v6h6"],
    image: ["M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M3 16l5-5 4 4 3-3 6 6", "M9 9.5h.01"],
    music: ["M9 18V6l10-2v12", "M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z", "M19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z"],
    video: ["M3 6h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z", "M16 10.5 22 7v10l-6-3.5z"],
    archive: ["M4 8h16v12H4z", "M3 4h18v4H3z", "M10 12h4"],
    code: ["M9 18l-6-6 6-6", "M15 6l6 6-6 6"],
    monitor: ["M3 5h18v11H3z", "M9 20h6", "M12 16v4"],
    phone: ["M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z", "M10.5 18.5h3"],
    terminal: ["M4 4h16v16H4z", "M8 9l3 3-3 3", "M13 15h3"],
    play: ["M7.5 5.5v13l10.5-6.5-10.5-6.5z"],
    pause: ["M8 5v14", "M16 5v14"],
    stop: ["M7 7h10v10H7z"],
    heart: ["M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"],
    pin: ["M12 17v5", "M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.3V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.7a2 2 0 0 0-1.1-1.8l-1.8-.9A2 2 0 0 1 15 10.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"],
    reply: ["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"],
    at: ["M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9"],
    menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
    paperclip: ["M20.5 11.5 12 20a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15 7.5"],
    chevron_right: ["M9 6l6 6-6 6"],
    zoom_in: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M20 20l-4-4", "M11 8v6", "M8 11h6"],
    zoom_out: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M20 20l-4-4", "M8 11h6"],
    updown: ["M8 9l4-4 4 4", "M8 15l4 4 4-4"],
    search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M20 20l-4-4"],
    refresh: ["M20 11a8 8 0 0 0-14.6-4.5L4 8", "M4 4v4h4", "M4 13a8 8 0 0 0 14.6 4.5L20 16", "M20 20v-4h-4"],
    eye: ["M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],

    //WINDOW BUTTONS
    win_minimize: ["M6 12h12"],
    fullscreen: ["M8 3H3v5", "M16 3h5v5", "M21 16v5h-5", "M8 21H3v-5"],
    win_maximize: ["M5 5h14v14H5z"],
    win_restore: ["M8 8h11v11H8z", "M16 8V5H5v11h3"],
};

export function Icon({ name, className }: { name: keyof typeof ICONS | string; className?: string })
{
    return (
        <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className ?? "h-4 w-4"}
            aria-hidden
        >
            {(ICONS[name] ?? []).map((path) => <path key={path} d={path} />)}
        </svg>
    );
}

//AN ICON THAT IS A BUTTON; THE LABEL IS ITS TOOLTIP AND NAME
export function IconButton(
{
    icon,
    label,
    onClick,
    tone,
    active,
    className,
}: {
    icon: string;
    label: string;
    onClick: () => void;
    tone?: "default" | "error" | "ok";
    active?: boolean;
    className?: string;
})
{
    const color = tone === "error"
        ? "text-error"
        : tone === "ok"
            ? "text-online"
            : active ? "text-text bg-active" : "text-muted hover:text-text";

    return (
        <button
            type="button"
            title={label}
            aria-label={label}
            onClick={onClick}
            className={`touch-target flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-hover ${color} ${className ?? ""}`}
        >
            <Icon name={icon} className="h-[18px] w-[18px]" />
        </button>
    );
}
