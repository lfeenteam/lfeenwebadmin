import { occupancyPercent } from './building-review.service';

// BUG-4488: "All buildings" showed occupancyCount (a count of occupied units) as if it were a percentage.
describe('occupancyPercent (BUG-4488)', () => {
  it('the only unit occupied → 100%', () => {
    expect(occupancyPercent(1, 1)).toBe(100);
  });

  it('1 of 4 units occupied → 25%', () => {
    expect(occupancyPercent(1, 4)).toBe(25);
  });

  it('rounds to a whole percentage', () => {
    expect(occupancyPercent(1, 3)).toBe(33);
    expect(occupancyPercent(2, 3)).toBe(67);
  });

  it('nothing occupied → 0%', () => {
    expect(occupancyPercent(0, 10)).toBe(0);
  });

  it('a building with no units never divides by zero', () => {
    expect(occupancyPercent(0, 0)).toBe(0);
    expect(occupancyPercent(1, 0)).toBe(0);
  });

  it('missing values count as 0', () => {
    expect(occupancyPercent(null, 4)).toBe(0);
    expect(occupancyPercent(undefined, undefined)).toBe(0);
  });

  it('never goes above 100% even if the count exceeds the units', () => {
    expect(occupancyPercent(5, 4)).toBe(100);
  });

  it('a negative count reads as 0%', () => {
    expect(occupancyPercent(-1, 4)).toBe(0);
  });
});
