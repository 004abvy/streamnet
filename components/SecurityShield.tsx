"use client";

import { useEffect } from "react";
import { JavaScriptInjector } from "../utils/javascriptInjector";

export default function SecurityShield() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    JavaScriptInjector.init();
  }, []);

  return null;
}
