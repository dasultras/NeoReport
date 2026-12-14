import { useEffect } from "react";

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · NeoReport`;
    return () => {
      document.title = "NeoReport";
    };
  }, [title]);
}
