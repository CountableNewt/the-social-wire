"use client";

export function TealFloatingNotes({ size = "sm" }: { size?: "sm" | "md" }) {
  const noteSize = size === "md" ? "size-3 -ml-1.5" : "size-2.5 -ml-[5px]";
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-visible text-teal-600 dark:text-teal-300"
    >
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`teal-float-note-1 absolute left-1/2 top-0.5 ${noteSize}`}
      >
        <path d="M6 12V3.5L13 2v8.5" />
        <circle cx="4.2" cy="12" r="2" />
        <circle cx="11.2" cy="10.5" r="2" />
      </svg>
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`teal-float-note-2 absolute left-1/2 top-0.5 ${noteSize}`}
      >
        <path d="M8 12.2V3l4 1.5" />
        <circle cx="6" cy="12.2" r="2.1" />
      </svg>
    </span>
  );
}
