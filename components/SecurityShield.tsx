"use client";

import { useEffect, useState } from "react";
import { JavaScriptInjector } from "../utils/javascriptInjector";

export default function SecurityShield() {
  const [devToolsDetected, setDevToolsDetected] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    JavaScriptInjector.init();

    // 1. Block DevTools, View Source, Save Page, and Print shortcuts outside inputs
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      const isMac = navigator.platform?.toUpperCase().includes("MAC");
      const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;
      const keyLower = (e.key || "").toLowerCase();

      // Always block F12 (DevTools)
      if (e.key === "F12" || e.keyCode === 123) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }

      // Block Inspect / Console / Element Picker / Network shortcuts
      if (
        (cmdOrCtrl && e.shiftKey && ["i", "j", "c", "k", "e"].includes(keyLower)) ||
        (isMac && e.metaKey && e.altKey && ["i", "j", "c", "u", "e"].includes(keyLower))
      ) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }

      if (isEditable) return;

      // Block View Source (Ctrl+U), Save Page (Ctrl+S), Print/Dump (Ctrl+P)
      if (cmdOrCtrl && ["u", "s", "p"].includes(keyLower)) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    };

    // 2. Block Right-Click context menu outside text inputs (prevents Inspect & Save As)
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      return false;
    };

    // 3. Prevent dragging posters/links/media and copying protected page text
    const handleDragStart = (e: DragEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "IMG" ||
          target.tagName === "A" ||
          target.tagName === "VIDEO")
      ) {
        e.preventDefault();
      }
    };

    const handleCopy = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true, passive: false });
    window.addEventListener("contextmenu", handleContextMenu, { capture: true, passive: false });
    window.addEventListener("dragstart", handleDragStart, { capture: true, passive: false });
    window.addEventListener("copy", handleCopy, { capture: true, passive: false });

    // 4. Production runtime hardening: silence console leaks & detect open DevTools debugger
    let devToolsInterval: ReturnType<typeof setInterval> | null = null;
    if (process.env.NODE_ENV === "production") {
      try {
        const noop = () => {};
        (["log", "info", "debug", "warn", "table", "dir"] as const).forEach((method) => {
          try {
            console[method] = noop;
          } catch {}
        });
      } catch {}

      const probeDevTools = () => {
        if (document.hidden) return;
        const start = performance.now();
        try {
          new Function("debugger")();
        } catch {}
        const elapsed = performance.now() - start;
        if (elapsed > 120) {
          setDevToolsDetected(true);
          try {
            console.clear();
          } catch {}
          document.querySelectorAll("video").forEach((v) => {
            try {
              v.pause();
            } catch {}
          });
        } else {
          setDevToolsDetected((prev) => (prev ? false : prev));
        }
      };

      devToolsInterval = setInterval(probeDevTools, 2500);
    }

    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("contextmenu", handleContextMenu, { capture: true });
      window.removeEventListener("dragstart", handleDragStart, { capture: true });
      window.removeEventListener("copy", handleCopy, { capture: true });
      if (devToolsInterval) clearInterval(devToolsInterval);
    };
  }, []);

  if (!devToolsDetected) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2147483647,
        background: "#070709",
        color: "#ffffff",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: "24px",
        userSelect: "none",
      }}
    >
      <h2 style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: "8px" }}>
        Access Restricted
      </h2>
      <p style={{ fontSize: "0.9rem", color: "#a1a1aa", maxWidth: "420px" }}>
        Developer Tools are disabled on StreamNet. Please close Developer Tools to continue watching.
      </p>
    </div>
  );
}
