import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn("fixed inset-0 z-[400] bg-[#0a0a0a99]", className)}
    {...props}
  />
));
DialogOverlay.displayName = "DialogOverlay";

const DialogContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { showClose?: boolean }
>(({ className, children, showClose = true, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "fixed left-1/2 top-[24vh] z-[401] w-[380px] max-w-[92vw] -translate-x-1/2",
        "rounded-[14px] border border-[#383838] bg-panel p-5 shadow-[0_30px_90px_rgba(0,0,0,0.65)] outline-none",
        className
      )}
      {...props}
    >
      {children}
      {showClose && (
        <DialogPrimitive.Close className="absolute right-3 top-3 rounded-md p-1 text-dim hover:bg-panel2 hover:text-ink">
          <X className="size-3.5" />
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
));
DialogContent.displayName = "DialogContent";

const DialogTitle = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn("text-[15px] font-medium", className)} {...props} />
));
DialogTitle.displayName = "DialogTitle";

const DialogDescription = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("mt-2 text-[13px] leading-relaxed text-dim", className)}
    {...props}
  />
));
DialogDescription.displayName = "DialogDescription";

/** App-standard prompt dialog. Resolves trimmed text or null on cancel. */
export function PromptDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = React.useState(props.initial ?? "");
  React.useEffect(() => {
    if (props.open) setValue(props.initial ?? "");
  }, [props.open, props.initial]);

  const submit = () => {
    const v = value.trim();
    if (!v) return;
    props.onSubmit(v);
    props.onOpenChange(false);
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogTitle>{props.title}</DialogTitle>
        <input
          autoFocus
          value={value}
          placeholder={props.placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          className="mt-4 w-full rounded-md border border-[#383838] bg-[#111] px-2.5 py-2 text-[13.5px] text-ink outline-none placeholder:text-dimmer focus:border-accent"
        />
        <div className="mt-5 flex justify-end gap-2">
          <DialogClose asChild>
            <button className="h-7 rounded-md border border-edge px-3 text-[12.5px] text-dim hover:text-ink">
              Cancel
            </button>
          </DialogClose>
          <button
            onClick={submit}
            className="h-7 rounded-md border border-[#1d2b3d] bg-[#16283d] px-3 text-[12.5px] text-[#cfe4ff] hover:bg-[#1a3050]"
          >
            {props.confirmLabel || "OK"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { Dialog, DialogTrigger, DialogClose, DialogContent, DialogTitle, DialogDescription };
