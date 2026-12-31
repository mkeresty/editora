"use client";

import { useEffect, useRef, useState } from "react";
import { prepareGuestAction } from "@/features/guests/actions";

export default function GuestHandoff() {
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = window.location.hash.slice(1);
    window.history.replaceState(window.history.state, "", "/guest");
    // A full navigation lets the auth proxy carry the credential-free path
    // through sign-in without caching the invitation in the client router.
    void prepareGuestAction(token.length === 22 ? token : "")
      .then(() => window.location.replace("/guest/accept"))
      .catch(() => setFailed(true));
  }, []);
  return (
    <main className="m-auto p-6" role="status">
      {failed
        ? "Could not open the invitation. Open your original link again."
        : "Opening invitation…"}
    </main>
  );
}
