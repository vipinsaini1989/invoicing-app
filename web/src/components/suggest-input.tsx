import type { ComponentProps } from "react";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { ComboboxContent, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";

type Props<T> = Omit<ComponentProps<typeof Input>, "value" | "onChange"> & {
  value: string;
  suggestions: T[];
  /** Shown beside the name, such as a price. Also tells apart suggestions with the same name. */
  detail: (item: T) => string;
  /** `match` is the suggestion picked, or the first one whose name was typed in full. */
  onChange: (value: string, match: T | undefined) => void;
};

/** Text input that offers past names but accepts any text. */
export function SuggestInput<T extends { name: string }>({ value, suggestions, detail, onChange, ...input }: Props<T>) {
  return (
    <Autocomplete.Root
      items={suggestions}
      itemToStringValue={(item: T) => item.name}
      limit={50}
      openOnInputClick
      value={value}
      onValueChange={(text, { reason }) => {
        // Picks are handled by the item itself, which knows which of two same-named entries it is.
        if (reason !== "item-press") onChange(text, suggestions.find((s) => s.name === text));
      }}
    >
      <Autocomplete.Input render={<Input autoComplete="off" {...input} />} />
      <ComboboxContent className="min-w-(--anchor-width) data-empty:hidden">
        <ComboboxList>
          {(item: T) => (
            <ComboboxItem
              key={item.name + detail(item)}
              value={item}
              className="min-h-11 justify-between px-3 text-base"
              onClick={() => onChange(item.name, item)}
            >
              <span className="min-w-0 wrap-anywhere">{item.name}</span>
              <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{detail(item)}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Autocomplete.Root>
  );
}
