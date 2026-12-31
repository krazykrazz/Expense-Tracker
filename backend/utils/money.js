/**
 * Money helpers for amounts stored as floating-point dollars: compare in whole cents, store rounded to the cent.
 */

// Exact totals of finite amounts can be larger than a Number holds, so plain digits are never "not finite".
const PLAIN_DECIMAL = /^[+-]?\d+(?:\.\d+)?$/;
// The number format SQLite's json_valid accepts, so SQL and JavaScript agree on which stored text is a balance.
const STORED_DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

const parseDecimal = (amount, errorMessage = 'Amount must be a finite number') => {
  if ((typeof amount !== 'number' && typeof amount !== 'string') || String(amount).trim() === '') {
    throw new TypeError(errorMessage);
  }
  const value = Number(amount);
  const text = String(amount).trim().toLowerCase();
  if (!Number.isFinite(value) && !PLAIN_DECIMAL.test(text)) throw new TypeError(errorMessage);

  const exponentIndex = text.indexOf('e');
  if (exponentIndex !== -1 && text.indexOf('e', exponentIndex + 1) !== -1) {
    if (typeof amount === 'string') return parseDecimal(value, errorMessage);
    throw new TypeError(errorMessage);
  }

  const mantissaEnd = exponentIndex === -1 ? text.length : exponentIndex;
  let start = 0;
  let negative = false;
  if (text[0] === '+' || text[0] === '-') {
    negative = text[0] === '-';
    start = 1;
  }

  let decimalIndex = -1;
  let digitCount = 0;
  let fractionLength = 0;
  let hasNonZeroDigit = false;
  for (let index = start; index < mantissaEnd; index++) {
    const code = text.charCodeAt(index);
    if (code === 46 && decimalIndex === -1) {
      decimalIndex = index;
    } else if (code >= 48 && code <= 57) {
      digitCount++;
      if (decimalIndex !== -1) fractionLength++;
      if (code !== 48) hasNonZeroDigit = true;
    } else {
      if (typeof amount === 'string') return parseDecimal(value, errorMessage);
      throw new TypeError(errorMessage);
    }
  }
  if (digitCount === 0) {
    if (typeof amount === 'string') return parseDecimal(value, errorMessage);
    throw new TypeError(errorMessage);
  }

  let exponent = 0;
  if (exponentIndex !== -1) {
    const exponentStart = exponentIndex + 1;
    const exponentText = text.slice(exponentStart);
    const exponentDigitsStart = exponentText[0] === '+' || exponentText[0] === '-' ? 1 : 0;
    if (exponentDigitsStart === exponentText.length) {
      if (typeof amount === 'string') return parseDecimal(value, errorMessage);
      throw new TypeError(errorMessage);
    }
    for (let index = exponentDigitsStart; index < exponentText.length; index++) {
      const code = exponentText.charCodeAt(index);
      if (code < 48 || code > 57) {
        if (typeof amount === 'string') return parseDecimal(value, errorMessage);
        throw new TypeError(errorMessage);
      }
    }
    exponent = Number(exponentText);
    if (!Number.isSafeInteger(exponent)) {
      if (typeof amount === 'string') return parseDecimal(value, errorMessage);
      throw new TypeError(errorMessage);
    }
  }

  let digits = decimalIndex === -1
    ? text.slice(start, mantissaEnd)
    : `${text.slice(start, decimalIndex)}${text.slice(decimalIndex + 1, mantissaEnd)}`;
  if (!hasNonZeroDigit) return { digits: '0', negative: false, scale: 0, value };

  let scale = fractionLength - exponent;
  if (scale < 0) {
    digits += '0'.repeat(-scale);
    scale = 0;
  }

  return { digits, negative, scale, value };
};

const formatDecimal = (digits, negative, scale) => {
  let result = digits;
  if (scale > 0) {
    result = result.padStart(scale + 1, '0');
    const decimalIndex = result.length - scale;
    result = `${result.slice(0, decimalIndex)}.${result.slice(decimalIndex)}`.replace(/0+$/, '').replace(/\.$/, '');
  }
  return `${negative && result !== '0' ? '-' : ''}${result}`;
};

/** Whole cents, for exact comparisons (`toCents(0.1 + 0.2) === toCents(0.3)`). */
const toCents = (amount) => Math.round(round2(amount) * 100);

/** Convert an exact whole-cent amount to a safe integer, or return null when it cannot. */
const toSafeCents = (amount) => {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(amount).trim());
  if (!match || /[1-9]/.test((match[3] || '').slice(2))) return null;
  const cents = Number(`${match[1]}${match[2]}${(match[3] || '').slice(0, 2).padEnd(2, '0')}`);
  return Number.isSafeInteger(cents) ? cents : null;
};

/** Rounded to the cent, for amounts that are stored or shown. */
const round2 = (amount) => {
  const value = Number(amount);
  if (!Number.isFinite(value)) return value;
  const decimalAmount = typeof amount === 'string' && amount.trim() !== '' ? amount : value;
  const part = parseDecimal(decimalAmount);
  if (part.value === 0 || Math.abs(part.value) >= Number.MAX_SAFE_INTEGER / 100) return part.value;

  let cents = BigInt(part.digits);
  const centsExponent = 2 - part.scale;
  if (centsExponent >= 0) {
    cents *= 10n ** BigInt(centsExponent);
  } else {
    const divisor = 10n ** BigInt(-centsExponent);
    const remainder = cents % divisor;
    cents /= divisor;
    if (remainder * 2n >= divisor) cents += 1n;
  }

  const rounded = Number(cents) / 100;
  return part.negative ? -rounded : rounded;
};

/** Sum decimal dollar amounts without losing precision in intermediate results. */
const sumMoneyExact = (amounts) => {
  if (!Array.isArray(amounts)) {
    throw new TypeError('sumMoney expects an array of finite amounts');
  }
  if (amounts.length === 0) return '0';

  let centTotal = 0;
  for (const amount of amounts) {
    if ((typeof amount !== 'number' && typeof amount !== 'string') || String(amount).trim() === '') {
      centTotal = null;
      break;
    }
    const text = String(amount).trim();
    const match = text.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
    const fraction = match && (match[3] || '');
    if (!match || /[1-9]/.test(fraction.slice(2))) {
      centTotal = null;
      break;
    }
    const cents = Number(`${match[1]}${match[2]}${fraction.slice(0, 2).padEnd(2, '0')}`);
    const nextTotal = centTotal + cents;
    if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(nextTotal)) {
      centTotal = null;
      break;
    }
    centTotal = nextTotal;
  }
  if (centTotal !== null) {
    const negative = centTotal < 0;
    return formatDecimal(String(Math.abs(centTotal)), negative, 2);
  }

  const parts = amounts.map(amount => {
    const { digits, negative, scale } = parseDecimal(amount, 'sumMoney expects an array of finite amounts');
    return { digits, negative, scale };
  });
  const scale = parts.reduce((maximum, part) => Math.max(maximum, part.scale), 0);

  let numericTotal = 0;
  for (const part of parts) {
    const scaled = Number(part.digits) * (10 ** (scale - part.scale)) * (part.negative ? -1 : 1);
    const nextTotal = numericTotal + scaled;
    if (!Number.isSafeInteger(scaled) || !Number.isSafeInteger(nextTotal)) {
      let exactTotal = 0n;
      for (const exactPart of parts) {
        const coefficient = BigInt(exactPart.digits) * (exactPart.negative ? -1n : 1n);
        exactTotal += coefficient * (10n ** BigInt(scale - exactPart.scale));
      }
      const negative = exactTotal < 0n;
      return formatDecimal((negative ? -exactTotal : exactTotal).toString(), negative, scale);
    }
    numericTotal = nextTotal;
  }

  const negative = numericTotal < 0;
  return formatDecimal(String(Math.abs(numericTotal)), negative, scale);
};

/** Add finite dollar amounts, returning a number for existing callers that need one. */
const sumMoney = (amounts) => Number(sumMoneyExact(amounts));

/** Subtract decimal dollar amounts without losing precision before the final number conversion. */
const subtractMoneyExact = (minuend, subtrahend) => {
  const part = parseDecimal(subtrahend);
  return sumMoneyExact([minuend, formatDecimal(part.digits, !part.negative, part.scale)]);
};
const subtractMoney = (minuend, subtrahend) => Number(subtractMoneyExact(minuend, subtrahend));

/** Multiply decimal dollar amounts without coercing either operand to binary floating point. */
const multiplyMoneyExact = (multiplicand, multiplier) => {
  const left = parseDecimal(multiplicand);
  const right = parseDecimal(multiplier);
  const product = (BigInt(left.digits) * BigInt(right.digits)).toString();
  return formatDecimal(product, left.negative !== right.negative, left.scale + right.scale);
};

/** Divide decimal dollar amounts and round the result to whole cents using integer arithmetic. */
const divideMoneyToCents = (dividend, divisor) => {
  const left = parseDecimal(dividend);
  const right = parseDecimal(divisor);
  if (right.digits === '0') throw new TypeError('Divisor must be a finite non-zero number');

  const numerator = BigInt(left.digits) * 100n * (10n ** BigInt(right.scale));
  const denominator = BigInt(right.digits) * (10n ** BigInt(left.scale));
  let cents = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder * 2n >= denominator) cents += 1n;

  return Number(formatDecimal(cents.toString(), left.negative !== right.negative, 2));
};

/** Divide decimal dollar amounts with integer arithmetic, rounded to the requested decimal places. */
const divideMoneyToPrecision = (dividend, divisor, decimalPlaces) => {
  const left = parseDecimal(dividend);
  const right = parseDecimal(divisor);
  if (right.digits === '0') throw new TypeError('Divisor must be a finite non-zero number');
  if (!Number.isSafeInteger(decimalPlaces) || decimalPlaces < 0) {
    throw new TypeError('Decimal places must be a non-negative safe integer');
  }

  const numerator = BigInt(left.digits) * (10n ** BigInt(decimalPlaces + right.scale));
  const denominator = BigInt(right.digits) * (10n ** BigInt(left.scale));
  let quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder * 2n >= denominator) quotient += 1n;

  return formatDecimal(
    quotient.toString(),
    left.negative !== right.negative,
    decimalPlaces
  );
};

/** Select the smaller exact decimal amount without coercing either value to Number. */
const minMoneyExact = (left, right) => {
  const leftPart = parseDecimal(left);
  const rightPart = parseDecimal(right);
  const scale = Math.max(leftPart.scale, rightPart.scale);
  const leftValue = BigInt(leftPart.digits) * (leftPart.negative ? -1n : 1n) *
    (10n ** BigInt(scale - leftPart.scale));
  const rightValue = BigInt(rightPart.digits) * (rightPart.negative ? -1n : 1n) *
    (10n ** BigInt(scale - rightPart.scale));
  return sumMoneyExact([leftValue <= rightValue ? left : right]);
};

/** Clamp an exact decimal amount at zero without converting it to binary floating point. */
const maxZeroMoneyExact = (amount) => {
  const part = parseDecimal(amount);
  return part.negative ? '0' : formatDecimal(part.digits, false, part.scale);
};

/**
 * Wrap a static SQL expression in SQLite cent rounding for dollar values.
 * The expression is SQL source, not user input.
 * @param {string} sqlExpr SQL expression that evaluates to a dollar amount
 * @returns {string} SQL expression rounded to two decimal places
 */
const roundMoney = (sqlExpr) => `ROUND(${sqlExpr}, 2)`;

/** Whether an amount entered in dollars has at most two decimals (12.5 and 12.50 yes, 12.505 no). */
const hasAtMostTwoDecimals = (amount) => {
  const value = Number(amount);
  return Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
};

/** Whether a stored money amount is a finite number, or text holding one in plain decimal notation. */
const isFiniteMoneyAmount = (amount) =>
  (typeof amount === 'number' || (typeof amount === 'string' && STORED_DECIMAL.test(amount.trim()))) &&
  Number.isFinite(Number(amount));

/** Whether the numeric value is already exactly a whole-cent amount. */
const hasCanonicalCents = (amount) => {
  try {
    if (!Number.isFinite(Number(amount))) return false;
    const { digits, scale } = parseDecimal(amount);
    if (scale <= 2) return true;

    let trailingZeroes = 0;
    for (let index = digits.length - 1; index >= 0 && digits[index] === '0'; index--) {
      trailingZeroes++;
    }
    return trailingZeroes >= scale - 2;
  } catch {
    return false;
  }
};

module.exports = {
  toCents,
  toSafeCents,
  round2,
  roundMoney,
  sumMoney,
  sumMoneyExact,
  subtractMoney,
  subtractMoneyExact,
  multiplyMoneyExact,
  divideMoneyToCents,
  divideMoneyToPrecision,
  minMoneyExact,
  maxZeroMoneyExact,
  hasAtMostTwoDecimals,
  isFiniteMoneyAmount,
  hasCanonicalCents
};
