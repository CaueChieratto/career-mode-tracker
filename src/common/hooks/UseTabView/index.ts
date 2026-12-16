import { useState, useRef, useEffect } from "react";
import type { Swiper as SwiperClass } from "swiper";
import { NavigationSessionStore } from "../../services/NavigationSessionStore";
import { scrollToTopSmooth } from "../../utils/scrollToTop";

export const useTabView = (
  storageKey: string,
  defaultIndex: number = 0,
) => {
  const [prevStorageKey, setPrevStorageKey] = useState(storageKey);
  const [activeIndex, setActiveIndex] = useState(() =>
    NavigationSessionStore.getTab(storageKey, defaultIndex),
  );
  const swiperRef = useRef<SwiperClass | null>(null);
  const cancelScrollRef = useRef<(() => void) | null>(null);

  let effectiveIndex = activeIndex;
  if (prevStorageKey !== storageKey) {
    setPrevStorageKey(storageKey);
    const saved = NavigationSessionStore.getTab(storageKey, defaultIndex);
    setActiveIndex(saved);
    effectiveIndex = saved;
  }

  useEffect(() => {
    const saved = NavigationSessionStore.getTab(storageKey, defaultIndex);
    swiperRef.current?.slideTo(saved, 0);
  }, [storageKey, defaultIndex]);

  useEffect(() => {
    NavigationSessionStore.setTab(storageKey, effectiveIndex);
  }, [effectiveIndex, storageKey]);

  useEffect(() => {
    return () => {
      cancelScrollRef.current?.();
      cancelScrollRef.current = null;
    };
  }, []);

  const handleTabClick = (index: number) => {
    cancelScrollRef.current?.();
    cancelScrollRef.current = scrollToTopSmooth();
    setActiveIndex(index);
    swiperRef.current?.slideTo(index);
  };

  const handleSlideChange = (swiper: SwiperClass) => {
    setActiveIndex(swiper.activeIndex);
  };

  return { activeIndex: effectiveIndex, swiperRef, handleTabClick, handleSlideChange };
};
