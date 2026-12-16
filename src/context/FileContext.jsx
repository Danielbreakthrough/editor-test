"use client";

import { createContext, useContext, useMemo, useState } from "react";

const FileContext = createContext(null);

export function FileProvider({ children }) {
  const [pendingFiles, setPendingFiles] = useState([]);
  // The finished document waiting on the preview page before download.
  // { blob, url, filename, contentType, toolLabel, toolSlug, text }
  const [result, setResult] = useState(null);

  const value = useMemo(
    () => ({
      pendingFiles,
      setPendingFiles,
      result,
      setResult(next) {
        setResult((prev) => {
          if (prev?.url) window.URL.revokeObjectURL(prev.url);
          return next;
        });
      },
      clearResult() {
        setResult((prev) => {
          if (prev?.url) window.URL.revokeObjectURL(prev.url);
          return null;
        });
      },
    }),
    [pendingFiles, result],
  );

  return <FileContext.Provider value={value}>{children}</FileContext.Provider>;
}

export function usePendingFiles() {
  return (
    useContext(FileContext) ?? {
      pendingFiles: [],
      setPendingFiles() {},
      result: null,
      setResult() {},
      clearResult() {},
    }
  );
}
