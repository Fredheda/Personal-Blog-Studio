import type { StatusFilter } from "../lib/posts-view";
import { Button } from "./Button";

const FILTERS: Array<{ id: StatusFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "drafts", label: "Drafts" },
  { id: "published", label: "Published" },
];

type Props = {
  filter: StatusFilter;
  counts: Record<StatusFilter, number>;
  text: string;
  onFilter: (filter: StatusFilter) => void;
  onText: (text: string) => void;
};

export function PostsFilter({ filter, counts, text, onFilter, onText }: Props) {
  return (
    <div className="my-4 flex flex-wrap items-center gap-3">
      <div role="group" aria-label="Show" className="flex gap-2">
        {FILTERS.map(({ id, label }) => (
          <Button key={id} className="m-0" aria-pressed={filter === id} onClick={() => onFilter(id)}>
            {label} {counts[id]}
          </Button>
        ))}
      </div>
      <input
        aria-label="Filter by title"
        placeholder="Filter by title"
        value={text}
        onChange={(event) => onText(event.target.value)}
        className="max-w-xs"
      />
    </div>
  );
}
