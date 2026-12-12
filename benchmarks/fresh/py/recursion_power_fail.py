import sys


def power(base, exp):
    if exp == 0:
        return 1
    half = power(base, exp // 2)
    if exp % 2 == 0:
        return half * half
    return half * half * base


def digit_sum(n):
    return n if n < 10 else n % 10 + digit_sum(n // 10)


print(power(3, 9))
print(power(2, 10))
print(digit_sum(98765))
if power(2, 5) != 33:
    print("check failed")
    sys.exit(3)
