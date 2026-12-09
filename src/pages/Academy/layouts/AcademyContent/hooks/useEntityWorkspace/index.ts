import { useState, useRef, useEffect } from "react";

export type UseEntityWorkspaceOptions = {
  resolveScrollTarget?: (activeComponent: string | null) => HTMLElement | null;
};

export const useEntityWorkspace = <T extends { id: string }>(
  entity: T | null,
  keepOpenState?: string,
  options?: UseEntityWorkspaceOptions,
) => {
  const entityId = entity ? entity.id : null;
  const storageKey = entityId ? `@workspace_active_${entityId}` : null;
  const [activeComponent, setActiveComponent] = useState<string | null>(() => {
    if (storageKey) {
      return localStorage.getItem(storageKey);
    }
    return null;
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const activeContentRef = useRef<HTMLDivElement>(null);
  const prevEntityIdRef = useRef<string | null>(entityId);
  const resolveScrollTargetRef = useRef(options?.resolveScrollTarget);
  resolveScrollTargetRef.current = options?.resolveScrollTarget;

  useEffect(() => {
    if (storageKey) {
      if (activeComponent) {
        localStorage.setItem(storageKey, activeComponent);
      } else {
        localStorage.removeItem(storageKey);
      }
    }
  }, [activeComponent, storageKey]);

  useEffect(() => {
    return () => {
      if (storageKey) {
        localStorage.removeItem(storageKey);
      }
    };
  }, [storageKey]);

  useEffect(() => {
    if (entityId) {
      if (
        prevEntityIdRef.current !== null &&
        entityId !== prevEntityIdRef.current
      ) {
        setActiveComponent((prevComponent) => {
          if (prevComponent === keepOpenState) return prevComponent;
          return null;
        });
      }
    }
    prevEntityIdRef.current = entityId;
  }, [entityId, keepOpenState]);

  useEffect(() => {
    if (!entityId && !activeComponent) return;

    const timer = window.setTimeout(() => {
      const customTarget = resolveScrollTargetRef.current?.(activeComponent);
      const element =
        customTarget ||
        (activeComponent ? activeContentRef.current : containerRef.current);

      if (element) {
        const offset = 13;
        const top =
          element.getBoundingClientRect().top + window.scrollY - offset;
        window.scrollTo({ top, behavior: "smooth" });
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
    };
  }, [activeComponent, entityId]);

  return {
    activeComponent,
    setActiveComponent,
    containerRef,
    activeContentRef,
  };
};
