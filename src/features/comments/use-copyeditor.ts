"use client";

import type { HocuspocusProvider } from "@hocuspocus/provider";
import { useEffect, useState } from "react";
import {
  COPYEDIT_STATE,
  COPYEDIT_SYNC,
  TASK_TTL,
  type CopyeditTask,
} from "@/lib/collaboration/copyedit";

type Presence = {
  task: CopyeditTask;
  canCancel: boolean;
};

export function useCopyeditor(provider: HocuspocusProvider | null) {
  const [presence, setPresence] = useState<
    (Presence & { provider: HocuspocusProvider }) | null
  >(null);
  useEffect(() => {
    if (!provider) return;
    let expiry: ReturnType<typeof setTimeout>;
    function clear() {
      clearTimeout(expiry);
      setPresence(null);
    }
    function receive({ payload }: { payload: string }) {
      if (!provider || !payload.startsWith(COPYEDIT_STATE)) return;
      clear();
      const current: Presence | null = JSON.parse(
        payload.slice(COPYEDIT_STATE.length),
      );
      if (current) {
        setPresence({ ...current, provider });
        expiry = setTimeout(clear, TASK_TTL);
      }
    }
    const sync = () => provider.sendStateless(COPYEDIT_SYNC);
    provider.on("stateless", receive);
    provider.on("synced", sync);
    provider.on("disconnect", clear);
    if (provider.synced) sync();
    return () => {
      clearTimeout(expiry);
      provider.off("stateless", receive);
      provider.off("synced", sync);
      provider.off("disconnect", clear);
    };
  }, [provider]);
  return presence?.provider === provider ? presence : null;
}
