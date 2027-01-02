import { StudioLoading } from "./studio-loading";
import { RetreatNavigation } from "./retreat-navigation";
import Link, { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { Button } from "./ui/button";
import { Menu, X } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

const subscribeToHydration = () => () => {};
import { useAuth } from "../context/auth-context";
import { IconHorizontal } from "./icon";

export function Header() {
  const pathname = usePathname();
  const { isAuthenticated, user } = useAuth();
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false
  );
  const [mobileMenuPath, setMobileMenuPath] = useState<string | null>(null);
  const mobileMenuOpen = mobileMenuPath === pathname;
  const menuButton = useRef<HTMLButtonElement>(null);

  const isActive = (path: string) => {
    if (path === "/") {
      return pathname === "/";
    }
    return pathname.startsWith(path);
  };

  const navLinks = [
    { path: "/about", label: "About" },
    { path: "/coaching", label: "Coaching" },
    { path: "/retreats", label: "Retreats & Workshops" },
    { path: "/blog", label: "Blog" },
    { path: "/contact", label: "Contact" },
  ];

  return (
    <header
      className="bg-background/95 supports-backdrop-filter:bg-background/60 sticky top-0 z-50 w-full border-b backdrop-blur"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !mobileMenuOpen) return;
        setMobileMenuPath(null);
        menuButton.current?.focus();
      }}
    >
      <div className="relative container mx-auto flex max-w-7xl items-center justify-between px-4 py-2">
        <Link href="/" className="flex items-center" aria-label="Shruti Turner - Home">
          <div className="h-14 sm:h-16">
            <IconHorizontal className="h-full w-auto" />
          </div>
        </Link>

        {/* Desktop Navigation */}
        <nav
          className="hidden items-center space-x-4 lg:flex xl:space-x-6"
          aria-label="Main navigation"
        >
          {navLinks.map((link) =>
            link.path === "/retreats" ? (
              <RetreatNavigation key={link.path} />
            ) : (
              <Link
                key={link.path}
                href={link.path}
                className={`hover:text-primary transition-colors ${
                  isActive(link.path) ? "text-primary" : "text-foreground"
                }`}
              >
                {link.label}
              </Link>
            )
          )}
        </nav>

        <div className="hidden items-center space-x-3 lg:flex">
          {hydrated && isAuthenticated ? (
            <Button asChild>
              <Link href="/dashboard">
                <span className="mr-2">{user?.avatarInitials || "?"}</span>
                My Studio
                <StudioNavigationPending />
              </Link>
            </Button>
          ) : (
            <>
              <Button asChild>
                <Link href="/coaching/enquire">
                  Enquire<span className="hidden xl:inline"> about coaching</span>
                </Link>
              </Button>
              <Link
                href="/login"
                className="text-muted-foreground hover:text-foreground px-2 py-2 text-sm transition-colors"
              >
                Client Login
              </Link>
            </>
          )}
        </div>

        {/* Mobile Menu Button */}
        <button
          ref={menuButton}
          className="flex h-11 w-11 items-center justify-center rounded-md lg:hidden"
          onClick={() => setMobileMenuPath(mobileMenuOpen ? null : pathname)}
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-main-menu"
          aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
        >
          {mobileMenuOpen ? <X /> : <Menu />}
        </button>
      </div>

      {/* Mobile Menu */}
      {mobileMenuOpen && (
        <div
          id="mobile-main-menu"
          className="bg-background max-h-[calc(100dvh-4.5rem)] overflow-y-auto overscroll-contain border-t lg:hidden"
        >
          <nav className="container mx-auto flex flex-col space-y-1 px-4 py-4">
            {navLinks.map((link) =>
              link.path === "/retreats" ? (
                <RetreatNavigation key={link.path} mobile />
              ) : (
                <Link
                  key={link.path}
                  href={link.path}
                  onClick={() => setMobileMenuPath(null)}
                  className={`hover:bg-secondary block rounded-md px-3 py-2 transition-colors ${
                    isActive(link.path) ? "text-primary bg-secondary" : "text-foreground"
                  }`}
                >
                  {link.label}
                </Link>
              )
            )}

            <div className="flex flex-col space-y-2 border-t pt-4">
              {hydrated && isAuthenticated ? (
                <Button asChild className="w-full">
                  <Link href="/dashboard">
                    My Studio
                    <StudioNavigationPending />
                  </Link>
                </Button>
              ) : (
                <>
                  <Button asChild className="w-full">
                    <Link href="/coaching/enquire" onClick={() => setMobileMenuPath(null)}>
                      Enquire about coaching
                    </Link>
                  </Button>
                  <Link
                    href="/login"
                    onClick={() => setMobileMenuPath(null)}
                    className="text-muted-foreground hover:bg-secondary hover:text-foreground rounded-md px-3 py-2 text-center text-sm transition-colors"
                  >
                    Client Login
                  </Link>
                </>
              )}
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}

function StudioNavigationPending() {
  const { pending } = useLinkStatus();
  return pending
    ? createPortal(
        <div className="bg-background fixed inset-0 z-100 overflow-y-auto">
          <StudioLoading />
        </div>,
        document.body
      )
    : null;
}
