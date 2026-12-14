memo = {}
calls = 0


def fib(n):
    global calls
    calls += 1
    if n < 2:
        return n
    if n in memo:
        return memo[n]
    memo[n] = fib(n - 1) + fib(n - 2)
    return memo[n]


print(fib(30))
print("calls:", calls)
print(sorted(memo.items())[:5])
