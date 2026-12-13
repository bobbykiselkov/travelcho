import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Toggle as TogglePrimitive } from "radix-ui"

/*
 * Toggles are pills: optical side padding (`optical-pad`, index.css) plus the room the rounded ends
 * take from the text, --pad-edge = 0.2146 × half the height (18px → 3.86px).
 */
const toggleVariants = cva(
  "group/toggle inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full text-[13px] leading-4 font-bold whitespace-nowrap text-muted-foreground pressable optical-pad [--icon:16px] hover:bg-glass-tint hover:text-foreground disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:opacity-90 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border border-input bg-transparent",
      },
      size: {
        default: "h-9 min-w-9 px-(--pad-x) [--pad-edge:3.86px] [--pad-y:10px]",
        sm: "h-8 min-w-8 px-(--pad-x) [--pad-edge:3.43px] [--pad-y:8px]",
        lg: "h-11 min-w-11 px-(--pad-x) text-[15px] [--pad-edge:4.72px] [--pad-y:14px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Toggle({
  className,
  variant = "default",
  size = "default",
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> &
  VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
