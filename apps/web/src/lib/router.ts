import { useEffect, useState } from "react";

// Hash routing (#/overview, #/reports/r-2711) so the app works on any static host
// and on company subdomains without server rewrites.
export function useRoute(): string[] {
  const read = () =>
    window.location.hash
      .replace(/^#\/?/, "")
      .split("/")
      .filter(Boolean);
  const [parts, setParts] = useState<string[]>(read);
  useEffect(() => {
    const onChange = () => {
      setParts(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return parts;
}

export function go(path: string) {
  window.location.hash = path.startsWith("/") ? path : `/${path}`;
}

export const href = (path: string) => `#/${path.replace(/^\//, "")}`;
