"""Rotate a ring buffer until the front matches the target; not in the training suite."""
def rotate(ring, target):
    steps = 0
    while ring and ring[0] != target:
        ring.append(ring.pop(0))
        steps += 1
        if steps > len(ring) + 2:
            break
    return steps

def main():
    print(rotate([3, 1, 4, 1, 5, 9], 5))
    print(rotate([2, 7, 1], 1))

if __name__ == "__main__":
    main()
