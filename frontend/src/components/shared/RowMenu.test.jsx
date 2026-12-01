import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import RowMenu from './RowMenu';

const setup = (extra = {}) => {
  const onEdit = vi.fn();
  const onDelete = vi.fn();
  render(
    <div>
      <RowMenu
        label="More actions for Car Loan"
        items={[
          { label: 'Edit', title: 'Edit Car Loan', onSelect: onEdit },
          { label: 'Delete', title: 'Delete Car Loan', danger: true, onSelect: onDelete, ...extra }
        ]}
      />
      <button type="button">Outside</button>
    </div>
  );
  return { onEdit, onDelete, button: screen.getByRole('button', { name: 'More actions for Car Loan' }) };
};

describe('RowMenu', () => {
  it('opens on click with focus on the first item, runs an item and returns focus to the button', () => {
    const { onDelete, button } = setup();
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('moves with the arrow keys, wraps, and jumps with Home / End', () => {
    const { button } = setup();
    fireEvent.keyDown(button, { key: 'ArrowUp' });
    const edit = screen.getByRole('menuitem', { name: 'Edit' });
    const del = screen.getByRole('menuitem', { name: 'Delete' });
    expect(del).toHaveFocus();

    fireEvent.keyDown(del, { key: 'ArrowDown' });
    expect(edit).toHaveFocus();
    fireEvent.keyDown(edit, { key: 'ArrowUp' });
    expect(del).toHaveFocus();
    fireEvent.keyDown(del, { key: 'Home' });
    expect(edit).toHaveFocus();
    fireEvent.keyDown(edit, { key: 'End' });
    expect(del).toHaveFocus();
  });

  it('closes on Escape (focus back on the button) and on a click outside', () => {
    const { button } = setup();
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Edit' }), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    fireEvent.click(button);
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens upward when the list would run past the bottom of the window', () => {
    const { button } = setup();
    fireEvent.click(button);
    expect(screen.getByRole('menu')).not.toHaveClass('up');
    fireEvent.click(button);

    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue({ top: window.innerHeight - 10, bottom: window.innerHeight + 60, left: 0, right: 0, width: 0, height: 70 });
    try {
      fireEvent.click(button);
      expect(screen.getByRole('menu')).toHaveClass('up');
    } finally {
      rect.mockRestore();
    }
  });

  it('skips a disabled item when moving', () => {
    const { button } = setup({ disabled: true });
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    const edit = screen.getByRole('menuitem', { name: 'Edit' });
    fireEvent.keyDown(edit, { key: 'ArrowDown' });
    expect(edit).toHaveFocus();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
  });
});
