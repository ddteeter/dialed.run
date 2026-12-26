import { useRef, useState } from "react";

/**
The brand lookup, as the server function's own shape (`searchBrandsFn`).
*/
export type BrandSearch = (input: {
  data: { prefix: string };
}) => Promise<readonly { name: string }[]>;

/**
 * F's brand suggestions (#2280): each keystroke asks the lookup, and the
 * list is the answer to what is typed now. An answer to an earlier
 * keystroke that lands late is dropped, and a lookup that fails leaves
 * the list as it is: a suggestion is a help, never an error (law 5).
 * With no lookup handed in, the list stays empty.
 */
export function useBrandSearch(search: BrandSearch | undefined): {
  options: readonly string[];
  onInput: (prefix: string) => void;
} {
  const [options, setOptions] = useState<readonly string[]>([]);
  const typed = useRef<string | undefined>(undefined);
  const onInput = (prefix: string): void => {
    typed.current = prefix;
    void search?.({ data: { prefix } }).then(
      (brands) => {
        if (typed.current === prefix) {
          setOptions(brands.map((brand) => brand.name));
        }
      },
      () => {
        // The list stays.
      },
    );
  };
  return { options, onInput };
}
