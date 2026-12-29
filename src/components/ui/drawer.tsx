import * as React from "react";
import { Drawer as DrawerPrimitive } from "vaul";

import { cn } from "@/lib/utils";

const Drawer = ({
  shouldScaleBackground = true,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Root>) => (
  <DrawerPrimitive.Root shouldScaleBackground={shouldScaleBackground} {...props} />
);
Drawer.displayName = "Drawer";

const DrawerTrigger = DrawerPrimitive.Trigger;

const DrawerPortal = DrawerPrimitive.Portal;

const DrawerClose = DrawerPrimitive.Close;

const DrawerOverlay = React.forwardRef<
  React.ElementRef<typeof DrawerPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DrawerPrimitive.Overlay
    ref={ref}
    className={cn("fixed inset-0 z-50 bg-ink/75 backdrop-blur-[5px]", className)}
    {...props}
  />
));
DrawerOverlay.displayName = DrawerPrimitive.Overlay.displayName;

const DrawerContent = React.forwardRef<
  React.ElementRef<typeof DrawerPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Content>
>(({ className, children, onOpenAutoFocus, onCloseAutoFocus, ...props }, ref) => {
  // Hardly any sheet here has a trigger of its own, and Vaul leaves the focus on the page under
  // it: Tab went through everything behind the sheet before it came to the first thing in it, and
  // a screen reader never heard that one was up. The sheet itself takes it, not its first control,
  // which may be a field with a keyboard to it. Closed, the button that opened it has it again.
  const opener = React.useRef<Element | null>(null);
  return (
    <DrawerPortal>
      <DrawerOverlay />
      <DrawerPrimitive.Content
        ref={ref}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement;
          onOpenAutoFocus?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          // Unless whoever closed it has sent the focus somewhere else already. On the page or on
          // the sheet around that button it is nowhere yet.
          const back = opener.current;
          if (back instanceof HTMLElement && document.activeElement?.contains(back))
            back.focus({ preventScroll: true });
        }}
        className={cn(
          // Every drawer in the app is anchored to the screen's edges, so with
          // viewport-fit=cover its last control lands under the home indicator and,
          // in landscape, its content runs under the notch. Here rather than at the
          // five call sites, because a sheet that forgets it is a button nobody can
          // press.
          //
          // Bare insets rather than the max() sheet.tsx needs: this element had no
          // padding of its own to clobber, so the inset lands OUTSIDE the p-4 its
          // header and content already carry — 47px to clear a notch and then the
          // usual 16px gutter inside it, which is the composition you want and not
          // a doubled one. On a phone with no notch every inset is 0 and nothing
          // here changes.
          "fixed inset-x-0 bottom-0 z-50 mt-24 flex h-auto flex-col outline-none rounded-t-[22px] border border-b-0 border-line bg-card shadow-[0_-12px_64px_oklch(0.09_0.04_280/50%)] pb-safe px-safe sm:mx-auto sm:max-w-[560px]",
          className,
        )}
        {...props}
      >
        <div className="mx-auto mt-2.5 h-1 w-11 shrink-0 rounded-full bg-border-strong" />
        {children}
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
});
DrawerContent.displayName = "DrawerContent";

const DrawerHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("grid gap-1.5 px-5 pb-3 pt-4 text-left", className)} {...props} />
);
DrawerHeader.displayName = "DrawerHeader";

const DrawerFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("mt-auto flex flex-col gap-2 px-5 py-4", className)} {...props} />
);
DrawerFooter.displayName = "DrawerFooter";

const DrawerTitle = React.forwardRef<
  React.ElementRef<typeof DrawerPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DrawerPrimitive.Title
    ref={ref}
    className={cn("nf-heading text-[1.8125rem]", className)}
    {...props}
  />
));
DrawerTitle.displayName = DrawerPrimitive.Title.displayName;

const DrawerDescription = React.forwardRef<
  React.ElementRef<typeof DrawerPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DrawerPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
));
DrawerDescription.displayName = DrawerPrimitive.Description.displayName;

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
