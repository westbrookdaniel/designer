import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[12.5px] transition-colors disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-panel2 text-ink hover:bg-panel3",
        ghost: "text-dim hover:bg-panel2 hover:text-ink",
        accent: "border border-accent-bg bg-accent-bg2 text-accent-ink hover:bg-accent-bg3",
        danger: "border border-danger-edge text-danger hover:bg-danger-bg",
        outline: "border border-edge text-dim hover:text-ink hover:bg-panel",
      },
      size: {
        default: "h-7 px-3",
        icon: "size-7 shrink-0",
        sm: "h-6 px-2 text-[11.5px]",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  )
);
Button.displayName = "Button";
