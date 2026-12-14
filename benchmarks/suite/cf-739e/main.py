import sys
from fractions import Fraction
from itertools import combinations

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
count, poke_limit, ultra_limit = map(int, lines[0].split())
poke = [Fraction(item) for item in lines[1].split()]
ultra = [Fraction(item) for item in lines[2].split()]
best = Fraction(0)
indexes = range(count)
for poke_count in range(poke_limit + 1):
    for poke_set in combinations(indexes, poke_count):
        chosen_poke = set(poke_set)
        for ultra_count in range(ultra_limit + 1):
            for ultra_set in combinations(indexes, ultra_count):
                chosen_ultra = set(ultra_set)
                expected = Fraction(0)
                for index in indexes:
                    has_poke = index in chosen_poke
                    has_ultra = index in chosen_ultra
                    if has_poke and has_ultra:
                        expected += poke[index] + ultra[index] - poke[index] * ultra[index]
                    elif has_poke:
                        expected += poke[index]
                    elif has_ultra:
                        expected += ultra[index]
                if expected > best:
                    best = expected
text = format(best, "f")
if "." in text:
    text = text.rstrip("0").rstrip(".")
print(text)
