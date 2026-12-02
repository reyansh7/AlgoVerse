"""M9 gallery: numerical iteration (scalars only)."""
from algoverse import trace


@trace
def newton_sqrt(x, steps=6):
    guess = x / 2
    for _ in range(steps):
        guess = (guess + x / guess) / 2
    return guess


if __name__ == "__main__":
    print(newton_sqrt(2.0))
