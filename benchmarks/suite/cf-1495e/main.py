import sys

MOD = 10 ** 9 + 7
data = list(map(int, sys.stdin.read().split()))
count = data[0]
groups = data[1]
cursor = 2
team = [0] * (count + 1)
cards = [0] * (count + 1)
previous = 0
seed = 0
base = 0
for _ in range(groups):
    end, limit, seed, base = data[cursor:cursor + 4]
    cursor += 4
    for robot in range(previous + 1, end + 1):
        drawn = seed
        seed = (seed * base + 233) % 1000000007
        team[robot] = (drawn % 2) + 1
        drawn = seed
        seed = (seed * base + 233) % 1000000007
        cards[robot] = (drawn % limit) + 1
    previous = end
played = [0] * (count + 1)
active = [True] * (count + 1)
current = 1
while active[current] and cards[current] > 0:
    cards[current] -= 1
    played[current] += 1
    if cards[current] == 0:
        active[current] = False
    nearest = None
    distance = count + 1
    for robot in range(1, count + 1):
        if not active[robot] or team[robot] == team[current]:
            continue
        gap = (robot - current + count) % count
        if gap < distance:
            distance = gap
            nearest = robot
    if nearest is None:
        break
    current = nearest
answer = 1
for robot in range(1, count + 1):
    answer = answer * (((played[robot] ^ (robot * robot)) + 1) % MOD) % MOD
print(answer)
