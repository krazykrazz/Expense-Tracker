import { useEffect, useId, useRef, useState } from 'react';
import usePlaceAutocomplete from '../../../hooks/usePlaceAutocomplete';
import { CATEGORIES } from '../../../utils/constants';
import '../../shared/PlaceAutocomplete.css';

/**
 * Add a bank transaction as an expense: place, category, date and notes, pre-filled from the bank and history.
 * @param {{txn: object, onSubmit: Function, onCancel: Function, busy: boolean, warnCardPayment?: boolean}} props
 */
const AddExpenseForm = ({ txn, onSubmit, onSplit, onCancel, busy, warnCardPayment = false }) => {
  const [fields, setFields] = useState({
    place: txn.place,
    type: txn.suggestedCategory || '',
    date: txn.date,
    notes: ''
  });
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const { filteredPlaces, showSuggestions, setShowSuggestions, filterPlaces } = usePlaceAutocomplete();
  const suggestionsId = useId();
  const placeInputRef = useRef(null);
  useEffect(() => {
    if (document.activeElement === placeInputRef.current) {
      filterPlaces(placeInputRef.current.value);
    }
  }, [filterPlaces]);
  const set = (name) => (event) => setFields(prev => ({ ...prev, [name]: event.target.value }));
  const selectPlace = (place) => {
    setFields(prev => ({ ...prev, place }));
    setShowSuggestions(false);
    setActiveSuggestionIndex(-1);
  };
  const handlePlaceKeyDown = (event) => {
    if (!showSuggestions || filteredPlaces.length === 0) return;
    const lastIndex = Math.min(filteredPlaces.length, 10) - 1;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActiveSuggestionIndex(prev => prev < lastIndex ? prev + 1 : 0);
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActiveSuggestionIndex(prev => prev > 0 ? prev - 1 : lastIndex);
        break;
      case 'Enter':
        if (activeSuggestionIndex >= 0) {
          event.preventDefault();
          selectPlace(filteredPlaces[activeSuggestionIndex]);
        }
        break;
      case 'Escape':
        setShowSuggestions(false);
        setActiveSuggestionIndex(-1);
        break;
      default:
        break;
    }
  };

  return (
    <form
      className="inbox-add-form"
      onSubmit={(event) => { event.preventDefault(); onSubmit(fields); }}
    >
      <div className="autocomplete-wrapper">
        <label>
          Place
          <input
            ref={placeInputRef}
            value={fields.place}
            onChange={(event) => {
              set('place')(event);
              filterPlaces(event.target.value);
              setActiveSuggestionIndex(-1);
            }}
            onFocus={() => filterPlaces(fields.place)}
            onBlur={() => {
              setShowSuggestions(false);
              setActiveSuggestionIndex(-1);
            }}
            onKeyDown={handlePlaceKeyDown}
            maxLength={200}
            autoComplete="off"
            role="combobox"
            aria-expanded={showSuggestions}
            aria-controls={suggestionsId}
            aria-activedescendant={activeSuggestionIndex >= 0 ? `${suggestionsId}-${activeSuggestionIndex}` : undefined}
          />
        </label>
        {showSuggestions && (
          <ul className="autocomplete-suggestions" id={suggestionsId} role="listbox">
            {filteredPlaces.slice(0, 10).map((place, index) => (
              // Keyboard navigation stays on the combobox input via aria-activedescendant.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={place}
                id={`${suggestionsId}-${index}`}
                role="option"
                aria-selected={index === activeSuggestionIndex}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => selectPlace(place)}
                className={`autocomplete-item${index === activeSuggestionIndex ? ' active' : ''}`}
              >
                {place}
              </li>
            ))}
          </ul>
        )}
      </div>
      <label>
        Category
        <select value={fields.type} onChange={set('type')} required>
          <option value="" disabled>Choose…</option>
          {CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
        </select>
      </label>
      <label>Date<input type="date" value={fields.date} onChange={set('date')} required /></label>
      <label>Notes<input value={fields.notes} onChange={set('notes')} maxLength={200} /></label>
      {warnCardPayment && (
        <div className="inbox-form-note" role="note">
          This looks like a credit card payment. Adding it as an expense counts the spending twice (it is already on the
          card). Use Record payment or Link to card payment instead.
        </div>
      )}
      <div className="inbox-form-actions">
        <button type="submit" className="bank-import-primary" disabled={busy || !fields.type}>Add expense</button>
        <button type="button" className="bank-import-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        {onSplit && (
          <button type="button" className="bank-import-link" onClick={onSplit} disabled={busy} title="The receipt covered several categories: add one expense for each">
            Split across categories
          </button>
        )}
      </div>
    </form>
  );
};

export default AddExpenseForm;
