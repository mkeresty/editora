"use client";

import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from "@hocuspocus/provider";
import { Awareness } from "y-protocols/awareness";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";

import { PendingEdits } from "./pending-edits";
import { presenceColor } from "./presence";

export type CollabStatus =
  "disabled" | "connecting" | "live" | "offline" | "denied";

export type CollabPeer = {
  clientId: number;
  id: string;
  name: string;
  color: string;
  isSelf: boolean;
};

const HOST = process.env.NEXT_PUBLIC_COLLAB_HOST?.replace(/^https:\/\//i, "").replace(/\/$/, "");
// Preserve unacknowledged local changes across in-app navigation in this tab.
// Only in-memory Yjs updates are replayed. Encrypted Markdown recovery always requires review.
const interrupted = new Map<string, Uint8Array>();

export function useCollaboration(input: {
  documentId: string;
  user: { id: string; name: string };
  canEdit: boolean;
}) {
  const {
    documentId,
    user: { id, name },
    canEdit,
  } = input;
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null);
  const [status, setStatus] = useState<CollabStatus>(
    HOST ? "connecting" : "disabled",
  );
  const [readOnly, setReadOnly] = useState(!canEdit);
  const [peers, setPeers] = useState<CollabPeer[]>([]);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">(
    "saved",
  );
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const reconnect = useRef<() => void>(() => {});
  const retry = useCallback(() => reconnect.current(), []);

  // DocumentEditor is keyed by document, identity and access. A single provider
  // and awareness object stay bound to the editor for the entire room session.
  useEffect(() => {
    if (!HOST) return;
    const doc = new Y.Doc();
    const key = JSON.stringify([id, documentId]);
    const pending = new PendingEdits();
    const replay = canEdit && interrupted.get(key);
    if (replay) {
      pending.add(replay);
      Y.applyUpdate(doc, replay);
      interrupted.delete(key);
    }
    const awareness = new Awareness(doc);
    awareness.setLocalStateField("user", {
      id,
      name,
      color: presenceColor(id),
    });

    let disposed = false;
    let denied = false;
    let retries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let handshake: ReturnType<typeof setTimeout> | undefined;
    let ticketRequest: AbortController | undefined;

    const socket = new HocuspocusProviderWebsocket({
      url: /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/.test(HOST)
        ? `ws://${HOST}`
        : `wss://${HOST}`,
      autoConnect: false,
      // Take ownership of retry scheduling before the library's close handler
      // starts another attempt. Logical room closes can leave a socket open.
      onClose: disconnect,
    });

    function disconnect() {
      if (disposed) return;
      clearTimeout(handshake);
      clearTimeout(timer);
      ticketRequest?.abort();
      socket.disconnect();
      setStatus(denied ? "denied" : "offline");
      if (!denied && navigator.onLine) {
        timer = setTimeout(connect, Math.min(30_000, 1_000 * 2 ** retries++));
      }
    }

    function connect() {
      if (disposed || denied || !navigator.onLine) return;
      clearTimeout(timer);
      clearTimeout(handshake);
      handshake = setTimeout(disconnect, 20_000);
      void socket.connect().catch(disconnect);
    }

    const instance = new HocuspocusProvider({
      websocketProvider: socket,
      name: documentId,
      document: doc,
      awareness,
      async token() {
        // Never reuse a stale permission or expired ticket on reconnect.
        ticketRequest?.abort();
        const request = new AbortController();
        ticketRequest = request;
        const response = await fetch("/api/collab/ticket", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ documentId }),
          signal: request.signal,
        });
        if (!response.ok) {
          denied = [401, 403, 404].includes(response.status);
          throw new Error("Ticket request failed");
        }
        const { ticket, userId } = await response.json();
        if (userId !== id) {
          denied = true;
          throw new Error("The signed-in account changed");
        }
        if (typeof ticket !== "string" || !ticket)
          throw new Error("Invalid ticket");
        return ticket;
      },
      onAuthenticationFailed: disconnect,
      onClose() {
        // A room-level CLOSE doesn't necessarily close the transport.
        if (socket.webSocket?.readyState === WebSocket.OPEN) disconnect();
      },
      onAuthenticated({ scope }) {
        if (!disposed) setReadOnly(!canEdit || scope === "readonly");
      },
      onSynced() {
        if (disposed || !instance.isAuthenticated) return;
        clearTimeout(handshake);
        retries = 0;
        refreshPeers();
        setProvider(instance);
        setStatus("live");
        if (pending.dirty) setSaveState("saving");
      },
      onStateless({ payload }) {
        if (disposed) return;
        const result = pending.acknowledge(payload);
        if (!result) return;
        setSaveState(result);
        if (result === "saved") setSavedAt(new Date());
      },
    });

    doc.on("update", (update, _origin, _doc, transaction) => {
      if (!canEdit || !transaction.local || disposed) return;
      pending.add(update);
      setSaveState("saving");
    });

    function refreshPeers() {
      if (disposed) return;
      const next = new Map<string, CollabPeer>();
      for (const [clientId, state] of awareness.getStates()) {
        const peer = state?.user;
        if (typeof peer?.id !== "string" || typeof peer.name !== "string")
          continue;
        next.set(peer.id, {
          clientId,
          id: peer.id,
          name: peer.name,
          color: presenceColor(peer.id),
          isSelf: peer.id === id,
        });
      }
      setPeers([...next.values()]);
    }
    awareness.on("change", refreshPeers);
    instance.attach();

    function beforeUnload(event: BeforeUnloadEvent) {
      if (pending.dirty) event.preventDefault();
    }

    reconnect.current = () => {
      denied = false;
      retries = 0;
      if (!navigator.onLine) return;
      setStatus("connecting");
      connect();
    };
    window.addEventListener("online", connect);
    window.addEventListener("offline", disconnect);
    window.addEventListener("beforeunload", beforeUnload);
    if (navigator.onLine) connect();
    else disconnect();

    return () => {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(handshake);
      ticketRequest?.abort();
      window.removeEventListener("online", connect);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("beforeunload", beforeUnload);
      awareness.off("change", refreshPeers);
      if (pending.dirty) interrupted.set(key, pending.merge());
      instance.destroy();
      socket.destroy();
      doc.destroy();
    };
  }, [documentId, id, name, canEdit]);

  return {
    enabled: Boolean(HOST),
    ready: provider !== null,
    status,
    readOnly: readOnly || status === "denied",
    ydoc: provider?.document ?? null,
    provider,
    peers,
    saveState,
    savedAt,
    retry,
  };
}
