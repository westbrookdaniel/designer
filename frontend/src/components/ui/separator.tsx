import { forwardRef, type HTMLAttributes } from "react";
import * as SeparatorPrimitive from "@radix-ui/react-separator";
import { cn } from "../../lib/utils";

export const Separator = forwardRef<
  HTMLDivElement,
  HTMLAttributes<HTMLDivElement> & { orientation?: "horizontal" | "vertical" }
>(({ className, orientation = "vertical", ...props }, ref) => (
  <SeparatorPrimitive.Root
    ref={ref}
    orientation={orientation}
    className={cn("shrink-0 bg-edge", orientation === "vertical" ? "w-px h-4" : "h-px w-full", className)}
    {...props}
  />
));
Separator.displayName = "Separator";
