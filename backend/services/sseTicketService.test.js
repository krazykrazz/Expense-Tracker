/**
 * sseTicketService: tickets are random, single-use and short-lived.
 */
const sseTicketService = require('./sseTicketService');

afterEach(() => {
  jest.restoreAllMocks();
  sseTicketService._clear();
});

describe('sseTicketService', () => {
  test('a ticket is accepted once and then refused', () => {
    const { ticket } = sseTicketService.issue();

    expect(sseTicketService.consume(ticket)).toBe(true);
    expect(sseTicketService.consume(ticket)).toBe(false);
  });

  test('tickets are unguessable: 64 hex characters, never repeated', () => {
    const tickets = Array.from({ length: 50 }, () => sseTicketService.issue().ticket);

    expect(new Set(tickets).size).toBe(50);
    tickets.forEach((ticket) => expect(ticket).toMatch(/^[0-9a-f]{64}$/));
  });

  test('a ticket expires after 30 seconds, and is used up by the attempt', () => {
    const start = Date.now();
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    const { ticket, expiresInSeconds } = sseTicketService.issue();
    expect(expiresInSeconds).toBe(30);

    now.mockReturnValue(start + 29 * 1000);
    expect(sseTicketService.consume(ticket)).toBe(true);

    now.mockReturnValue(start);
    const second = sseTicketService.issue().ticket;
    now.mockReturnValue(start + 31 * 1000);
    expect(sseTicketService.consume(second)).toBe(false);
  });

  test.each([undefined, null, '', 42, {}, ['x'], 'not-a-ticket'])('refuses %p', (value) => {
    expect(sseTicketService.consume(value)).toBe(false);
  });

  test('the store is bounded: the oldest ticket is dropped past the limit', () => {
    const first = sseTicketService.issue().ticket;
    for (let i = 0; i < sseTicketService.MAX_TICKETS; i++) sseTicketService.issue();

    expect(sseTicketService.consume(first)).toBe(false);
  });
});
