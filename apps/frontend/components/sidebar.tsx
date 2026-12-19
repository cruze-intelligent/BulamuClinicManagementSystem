'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LogOut, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { BrandMark, TAGLINE } from '@/components/brand';
import { useAuth, getHomePath } from '@/lib/useAuth';
import { useSidebar } from '@/lib/sidebar-provider';
import { ThemeToggle } from '@/components/theme-toggle';
import { roleLabel } from '@/lib/role-labels';
import { useUnreadNotifications } from '@/lib/useUnreadNotifications';
import { ALWAYS_SHOWN, NAV_ITEMS } from '@/lib/nav-items';
import { clearStaffSession } from '@/lib/staff-session';
import { exitRolePreview, previewRole } from '@/lib/session-storage';
import { useFacilityLogo } from '@/lib/facility-logo';

/** Who is signed in, and at which facility - with the facility's own logo when it has one. */
function SignedInCard({ name, role, facility, logo }: { name: string; role: string; facility?: string; logo: string | null }) {
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/50">
      {(facility || logo) && (
        <div className="mb-2.5 flex items-center gap-2.5 border-b border-slate-200 pb-2.5 dark:border-slate-700">
          {logo && (
            <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-white p-1 ring-1 ring-slate-200 dark:ring-slate-700">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={logo} alt="" className="max-h-full max-w-full object-contain" />
            </span>
          )}
          {facility && <p className="min-w-0 text-xs font-semibold leading-snug text-slate-700 dark:text-slate-300">{facility}</p>}
        </div>
      )}
      <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{name}</p>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{role}</p>
    </div>
  );
}

const navItems = NAV_ITEMS;

function NavLinks({
  items,
  pathname,
  compact,
  onNavigate,
  badges = {},
}: {
  items: typeof navItems;
  pathname: string;
  compact: boolean;
  onNavigate?: () => void;
  badges?: Record<string, number>;
}) {
  return (
    <nav className="flex-1 space-y-1 overflow-y-auto p-4">
      {items.map((item) => {
        const active = pathname === item.path;
        const badge = badges[item.path] || 0;
        return (
          <Link
            key={item.path}
            href={item.path}
            data-tour={`nav-${item.path}`}
            title={compact ? item.name : undefined}
            onClick={onNavigate}
            className={`relative flex min-h-10 items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors ${compact ? 'justify-center' : ''} ${
              active
                ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-400'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-50'
            }`}
          >
            <item.icon className="size-4 shrink-0" aria-hidden="true" />
            {!compact && <span className="truncate">{item.name}</span>}
            {badge > 0 && (
              <span
                aria-label={`${badge} ${item.path === '/notes' ? 'reminders due' : 'unread'}`}
                className={`rounded-full bg-emerald-600 px-1.5 text-[11px] font-semibold leading-5 text-white ${
                  compact ? 'absolute right-1 top-1' : 'ml-auto'
                }`}
              >
                {badge > 99 ? '99+' : badge}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export function Sidebar() {
  const rawPathname = usePathname();
  // The static export runs with trailingSlash: true, so usePathname() returns
  // e.g. "/dashboard/" at runtime - strip it so active-link matching against
  // item.path (defined without a trailing slash) actually works.
  const pathname = rawPathname !== '/' && rawPathname.endsWith('/') ? rawPathname.slice(0, -1) : rawPathname;
  const router = useRouter();
  const { user, hasRole } = useAuth();
  const { collapsed, toggleCollapsed, mobileOpen, closeMobile } = useSidebar();
  const [mounted, setMounted] = useState(false);
  const logo = useFacilityLogo(user?.role === 'SUPER_ADMIN' ? null : user?.clinicId);
  const facility = (user as { clinic?: { name?: string } } | null)?.clinic?.name;

  useEffect(() => {
    setMounted(true);
  }, []);

  // Platform admins have no facility notifications, so don't poll for them.
  const unreadNotifications = useUnreadNotifications(
    '/notifications/unread-count',
    'token',
    Boolean(user) && user?.role !== 'SUPER_ADMIN'
  );
  const unreadMessages = useUnreadNotifications(user?.role === 'SUPER_ADMIN' ? '/chat/super-admin/unread-count' : '/chat/unread-count', 'token', Boolean(user));
  const dueNotes = useUnreadNotifications('/notes/due-count', 'token', Boolean(user));
  const badges = { '/notes': dueNotes, '/notifications': unreadNotifications, '/messages': unreadMessages, '/super-admin/messages': unreadMessages };

  if (!mounted || !user) return null;

  const handleLogout = () => {
    if (previewRole()) { exitRolePreview(); return; }
    clearStaffSession();
    router.push('/');
  };

  // What their roles give them, less any part the administrator has left out for them.
  const hiddenSections: string[] = Array.isArray(user?.hiddenSections) ? user.hiddenSections : [];
  const filteredNavItems = navItems.filter((item) => hasRole(...item.roles) && (ALWAYS_SHOWN.includes(item.path) || !hiddenSections.includes(item.path)));

  return (
    <>
      {/* Desktop sidebar - persistent, collapsible to an icon rail. Hidden below lg. */}
      <aside
        className={`fixed left-0 top-0 z-40 hidden h-screen flex-col border-r border-slate-200 bg-white shadow-sm transition-[width] duration-200 lg:flex dark:border-slate-800 dark:bg-slate-900 ${
          collapsed ? 'w-20' : 'w-64'
        }`}
      >
        <div className="border-b border-slate-200 p-5 dark:border-slate-800">
          <Link href={getHomePath(user)} className={`flex items-center gap-3 ${collapsed ? 'justify-center' : ''}`} title="Go to dashboard">
            <BrandMark />
            {!collapsed && (
              <div className="min-w-0">
                <h1 className="text-lg font-semibold tracking-tight text-slate-950 dark:text-slate-50">Bulamu</h1>
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{TAGLINE}</p>
              </div>
            )}
          </Link>
          {!collapsed && (
            <div className="mt-5">
              <SignedInCard name={user.name} role={roleLabel(user.role)} facility={facility} logo={logo} />
            </div>
          )}
        </div>

        <NavLinks items={filteredNavItems} pathname={pathname} compact={collapsed} badges={badges} />

        <div className="border-t border-slate-200 p-4 space-y-1 dark:border-slate-800">
          <button
            onClick={toggleCollapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`flex min-h-10 items-center gap-3 rounded-md px-3 py-2.5 text-sm text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-950 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-50 ${
              collapsed ? 'justify-center' : 'w-full'
            }`}
          >
            {collapsed ? <PanelLeftOpen className="size-4 shrink-0" aria-hidden="true" /> : <PanelLeftClose className="size-4 shrink-0" aria-hidden="true" />}
            {!collapsed && <span className="truncate">Collapse</span>}
          </button>
          <ThemeToggle collapsed={collapsed} />
          <button
            onClick={handleLogout}
            title={collapsed ? 'Sign out' : undefined}
            className={`flex min-h-10 items-center gap-2 rounded-md px-4 py-2 text-sm font-medium text-rose-700 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50 ${
              collapsed ? 'justify-center' : 'w-full justify-center'
            }`}
          >
            <LogOut className="size-4 shrink-0" aria-hidden="true" />
            {!collapsed && 'Sign out'}
          </button>
        </div>
      </aside>

      {/* Mobile drawer - overlay + slide-in panel, always full width. lg and up never show this. */}
      <div
        role="presentation"
        onClick={closeMobile}
        className={`fixed inset-0 z-40 bg-slate-950/50 transition-opacity duration-200 lg:hidden ${
          mobileOpen ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      <aside
        className={`fixed left-0 top-0 z-50 flex h-screen w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white shadow-lg transition-transform duration-200 lg:hidden dark:border-slate-800 dark:bg-slate-900 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 p-5 dark:border-slate-800">
          <Link href={getHomePath(user)} onClick={closeMobile} className="flex items-center gap-3" title="Go to dashboard">
            <BrandMark />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold tracking-tight text-slate-950 dark:text-slate-50">Bulamu</h1>
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{TAGLINE}</p>
            </div>
          </Link>
          <button
            onClick={closeMobile}
            aria-label="Close menu"
            className="flex size-9 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 px-4">
          <SignedInCard name={user.name} role={roleLabel(user.role)} facility={facility} logo={logo} />
        </div>

        <NavLinks items={filteredNavItems} pathname={pathname} compact={false} onNavigate={closeMobile} badges={badges} />

        <div className="border-t border-slate-200 p-4 space-y-1 dark:border-slate-800">
          <ThemeToggle collapsed={false} />
          <button
            onClick={handleLogout}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium text-rose-700 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
          >
            <LogOut className="size-4 shrink-0" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </aside>
    </>
  );
}
