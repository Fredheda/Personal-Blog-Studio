import type { ListItem } from "./studio-api";

export type StatusFilter = "all" | "drafts" | "published";

export function countPosts(items: ListItem[]): Record<StatusFilter, number> {
  const published = items.filter((post) => post.published).length;
  return { all: items.length, drafts: items.length - published, published };
}

export function visiblePosts(items: ListItem[], filter: StatusFilter, text: string): ListItem[] {
  const needle = text.trim().toLowerCase();
  return items.filter((post) => {
    if (filter === "drafts" && post.published) return false;
    if (filter === "published" && !post.published) return false;
    return (post.title || "(untitled)").toLowerCase().includes(needle);
  });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Parts = { year: number; month: number; day: number; hour: string; minute: string };

function partsOf(date: Date, timeZone: string | undefined): Parts {
  const found = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: string) => found.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(pick("year")),
    month: Number(pick("month")),
    day: Number(pick("day")),
    hour: pick("hour"),
    minute: pick("minute"),
  };
}

const dayNumber = (parts: Parts) => Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000);

const dateLabel = (parts: Parts) => `${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`;

export function editedLabel(iso: string, now: Date, timeZone?: string): string {
  const then = partsOf(new Date(iso), timeZone);
  const age = dayNumber(partsOf(now, timeZone)) - dayNumber(then);
  const time = `${then.hour}:${then.minute}`;
  if (age === 0) return `Today, ${time}`;
  if (age === 1) return `Yesterday, ${time}`;
  return dateLabel(then);
}

export function editedTitle(iso: string, timeZone?: string): string {
  const then = partsOf(new Date(iso), timeZone);
  return `${dateLabel(then)}, ${then.hour}:${then.minute}`;
}
