'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CreateProjectDialog } from './islands';

export type ShellProject = { projectId: string; name: string; lifecycle: string };

function useFocusTrap(open: boolean, onClose: () => void, returnRef?: React.RefObject<HTMLElement | null>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = containerRef.current;
    if (node) {
      const focusable = node.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      (focusable ?? node).focus();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      const target = returnRef?.current ?? previous;
      target?.focus?.();
    };
  }, [open, onClose, returnRef]);
  return containerRef;
}

export function ConsoleShell({
  ownerName,
  projects,
  activeProjectId,
  children,
}: {
  ownerName: string;
  projects: ShellProject[];
  activeProjectId?: string;
  children: ReactNode;
}) {
  const pathname = usePathname() || '/console';
  const pathProjectId = pathname.startsWith('/console/projects/') ? pathname.split('/')[3] : undefined;
  const currentProjectId = activeProjectId ?? pathProjectId;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useFocusTrap(drawerOpen, () => setDrawerOpen(false), menuButtonRef);
  const activeProject = projects.find((p) => p.projectId === currentProjectId) ?? null;
  const brainHref = activeProject ? `/console/projects/${activeProject.projectId}/brain` : '/console';
  const studioHref = activeProject ? `/console/projects/${activeProject.projectId}/studio` : '/console';
  const navItems = [
    { href: '/console', label: 'Portfolio' },
    { href: '/console/approvals', label: 'Approvals' },
    { href: '/console', label: 'Projects' },
    { href: brainHref, label: 'Brain' },
    { href: studioHref, label: 'Studio' },
    { href: '/console/settings', label: 'Settings' },
  ];
  const isCurrent = (href: string, label: string) => {
    if (href === '/console') return pathname === '/console' && label === 'Portfolio';
    return pathname === href || pathname.startsWith(`${href}/`);
  };
  const crumbs: Array<{ label: string; href?: string }> = [{ label: 'Workspace', href: '/console' }];
  if (pathname.startsWith('/console/approvals')) crumbs.push({ label: 'Approvals' });
  else if (pathname.startsWith('/console/settings')) crumbs.push({ label: 'Settings' });
  else if (pathname.startsWith('/console/projects/')) {
    const segment = pathname.split('/')[3] ?? activeProjectId;
    const project = projects.find((p) => p.projectId === segment) ?? activeProject;
    crumbs.push({ label: project?.name ?? 'Project', href: `/console/projects/${segment}` });
    if (pathname.endsWith('/studio')) crumbs.push({ label: 'Studio' });
    if (pathname.endsWith('/brain')) crumbs.push({ label: 'Brain' });
  } else crumbs.push({ label: 'Portfolio' });

  const nav = (
    <nav className="console-nav" aria-label="Console" data-testid="side-nav">
      <ul>
        {navItems.map((item) => (
          <li key={`${item.label}-${item.href}`}>
            <Link
              href={item.href}
              aria-current={isCurrent(item.href, item.label) ? 'page' : undefined}
              onClick={() => setDrawerOpen(false)}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );

  return (
    <div className="console-layout" data-testid="console-shell-ready">
      <a className="console-skip-link" href="#console-main">
        Skip to main content
      </a>
      <aside className="console-sidebar">
        <div className="console-brand">AI Entrepreneur</div>
        {nav}
        <div className="console-muted">{ownerName}</div>
        <CreateProjectDialog />
      </aside>
      <div style={{ minWidth: 0 }}>
        <header className="console-header console-main" style={{ paddingBottom: 12 }}>
          <div className="console-mobile-only">
            <button
              type="button"
              className="console-button console-button-icon"
              ref={menuButtonRef}
              aria-expanded={drawerOpen}
              aria-controls="console-mobile-drawer"
              aria-label="Open menu"
              data-testid="mobile-menu"
              onClick={() => setDrawerOpen((v) => !v)}
            >
              ☰
            </button>
          </div>
          <nav aria-label="Breadcrumb">
            <ol>
              {crumbs.map((crumb, i) => (
                <li key={`${crumb.label}-${i}`}>
                  {crumb.href ? <Link href={crumb.href}>{crumb.label}</Link> : <span>{crumb.label}</span>}
                  {i < crumbs.length - 1 ? <span aria-hidden="true"> / </span> : null}
                </li>
              ))}
            </ol>
          </nav>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div className="console-mobile-only">
              <CreateProjectDialog triggerTestId="" />
            </div>
          </div>
        </header>
        {drawerOpen ? (
          <div className="console-modal-backdrop" onClick={() => setDrawerOpen(false)}>
            <div
              className="console-drawer"
              id="console-mobile-drawer"
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="Console menu"
              tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="console-brand">AI Entrepreneur</div>
              {nav}
              <CreateProjectDialog triggerTestId="" />
              <button
                type="button"
                className="console-button"
                onClick={() => setDrawerOpen(false)}
                style={{ marginTop: 12 }}
              >
                Close menu
              </button>
            </div>
          </div>
        ) : null}
        <div id="console-main" className="console-main" tabIndex={-1}>
          {children}
        </div>
      </div>
      <div id="toast-region" className="console-toast" data-testid="toast-region" aria-live="polite" hidden />
    </div>
  );
}
