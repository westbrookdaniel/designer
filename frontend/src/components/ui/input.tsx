import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "../../lib/utils";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "w-full rounded-md border border-edge-strong bg-field px-2.5 py-1.5 text-[13px] text-ink outline-none placeholder:text-dimmer focus:border-accent",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";
