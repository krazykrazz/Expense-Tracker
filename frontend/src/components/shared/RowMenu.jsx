import { useState, useRef, useEffect, useLayoutEffect, useId } from 'react';
import './RowMenu.css';

/** The nearest ancestor that clips or scrolls (the modal body), else the viewport. */
const clipBottom = (el) => {
  for (let node = el?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (/(auto|scroll|hidden|clip)/.test(overflowY)) return node.getBoundingClientRect().bottom;
  }
  return window.innerHeight;
};

/**
 * A row's secondary actions behind a ⋯ button (menu button pattern): Enter / Space / ArrowDown open it on the first
 * item, ArrowUp on the last; arrows move, Home / End jump, Escape or Tab close it, and focus returns to the button.
 *
 * @param {{label: string, items: Array<{label: string, title?: string, onSelect: () => void, danger?: boolean,
 *   disabled?: boolean}>, disabled?: boolean}} props label is the button's accessible name, e.g. "More actions for Car Loan"
 */
const RowMenu = ({ label, items, disabled = false }) => {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const buttonRef = useRef(null);
  const itemRefs = useRef([]);
  const focusOnOpen = useRef(0);
  const menuId = useId();

  const enabled = items.map((item, i) => (item.disabled ? null : i)).filter(i => i !== null);

  const close = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  };

  // Open upward when the list would run past the bottom of the scrolling container (the last rows of a list)
  useLayoutEffect(() => {
    if (!open) { setUp(false); return; }
    const list = listRef.current;
    if (list && list.getBoundingClientRect().bottom > clipBottom(rootRef.current)) setUp(true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[focusOnOpen.current]?.focus();
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const openAt = (index) => {
    focusOnOpen.current = index;
    setOpen(true);
  };

  const handleButtonKeyDown = (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); openAt(enabled[0]); }
    if (event.key === 'ArrowUp') { event.preventDefault(); openAt(enabled[enabled.length - 1]); }
  };

  const handleMenuKeyDown = (event) => {
    const current = enabled.indexOf(itemRefs.current.indexOf(document.activeElement));
    const move = (to) => { event.preventDefault(); itemRefs.current[enabled[to]]?.focus(); };
    switch (event.key) {
      case 'ArrowDown': move(current >= enabled.length - 1 ? 0 : current + 1); break;
      case 'ArrowUp': move(current <= 0 ? enabled.length - 1 : current - 1); break;
      case 'Home': move(0); break;
      case 'End': move(enabled.length - 1); break;
      case 'Escape': event.preventDefault(); event.stopPropagation(); close(); break;
      case 'Tab': close(false); break;
      default:
    }
  };

  return (
    <div className={`row-menu${open ? ' open' : ''}`} ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="row-menu-button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => (open ? close(false) : openAt(enabled[0]))}
        onKeyDown={handleButtonKeyDown}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div ref={listRef} className={`row-menu-list${up ? ' up' : ''}`} role="menu" id={menuId} aria-label={label} onKeyDown={handleMenuKeyDown}>
          {items.map((item, i) => (
            <button
              key={item.label}
              ref={el => { itemRefs.current[i] = el; }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              title={item.title}
              disabled={item.disabled}
              className={`row-menu-item${item.danger ? ' danger' : ''}`}
              onClick={() => { close(); item.onSelect(); }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default RowMenu;
