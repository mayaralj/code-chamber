// Imports
import { useRef, useState, useCallback, useEffect } from "react";

// Custom hook to handle resizable split view
const useResizableSplit = ({
  axis = "horizontal",
  initialSize = 50,
  minSize = 20,
  maxSize = 80,
} = {}) => {
  const containerRef = useRef(null);
  const [size, setSize] = useState(initialSize);
  const draggingRef = useRef(false);

  // Start dragging on divider mousedown or touchstart
  const handleDragStart = useCallback(
    (e) => {
      if (e.cancelable !== false) {
        e.preventDefault();
      }
      draggingRef.current = true;
      document.body.style.cursor =
        axis === "horizontal" ? "col-resize" : "row-resize";
      document.body.style.userSelect = "none";
    },
    [axis],
  );

  // Track mouse and touch movement/release globally
  useEffect(() => {
    const updateSize = (clientX, clientY) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      let percent;
      if (axis === "horizontal") {
        percent = ((clientX - rect.left) / rect.width) * 100;
      } else {
        percent = ((clientY - rect.top) / rect.height) * 100;
      }
      percent = Math.min(maxSize, Math.max(minSize, percent));
      setSize(percent);
    };

    const handleMouseMove = (e) => {
      updateSize(e.clientX, e.clientY);
    };

    const handleTouchMove = (e) => {
      if (!draggingRef.current) return;
      const touch = e.touches?.[0];
      if (!touch) return;
      if (e.cancelable !== false) {
        e.preventDefault();
      }
      updateSize(touch.clientX, touch.clientY);
    };

    const handleDragEnd = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleDragEnd);
    window.addEventListener("touchmove", handleTouchMove, { passive: false });
    window.addEventListener("touchend", handleDragEnd);
    window.addEventListener("touchcancel", handleDragEnd);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleDragEnd);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleDragEnd);
      window.removeEventListener("touchcancel", handleDragEnd);
    };
  }, [axis, minSize, maxSize]);

  return { containerRef, size, setSize, handleDragStart };
};

export default useResizableSplit;
