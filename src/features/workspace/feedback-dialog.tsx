import { CopyIcon, MailIcon } from "lucide-react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const email = "hello@editora.sh";

async function copyAddress() {
  try {
    await navigator.clipboard.writeText(email);
    toast.success("Email address copied.");
  } catch {
    toast.error("Select the email address and copy it manually.");
  }
}

export function FeedbackDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send feedback</DialogTitle>
          <DialogDescription>
            Found a bug or have an idea for Editora? Write to us at{" "}
            <span className="select-all font-medium text-foreground">{email}</span>.
            Your email draft won’t include any document or workspace details.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={copyAddress}>
            <CopyIcon data-icon="inline-start" />
            Copy address
          </Button>
          <a
            className={buttonVariants()}
            href={`mailto:${email}?subject=Editora%20feedback`}
          >
            <MailIcon data-icon="inline-start" />
            Open email app
          </a>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
