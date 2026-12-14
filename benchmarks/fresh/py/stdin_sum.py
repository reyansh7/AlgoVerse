n = int(input())
total = 0
nums = []
for _ in range(n):
    x = int(input())
    nums.append(x)
    total += x
print("count", n)
print("sum", total)
print("max", max(nums), "min", min(nums))
