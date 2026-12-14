import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
n, count = map(int, lines[0].split())
price = {}
for line in lines[1:1 + count]:
    shop, movie, cost = map(int, line.split())
    price[(shop, movie)] = cost
rented = set()
for line in lines[1 + count:]:
    parts = line.split()
    if parts[0] == "search":
        movie = int(parts[1])
        shops = sorted(
            (cost, shop)
            for (shop, owned), cost in price.items()
            if owned == movie and (shop, movie) not in rented
        )
        print(*(shop for _, shop in shops[:5]))
    elif parts[0] == "rent":
        rented.add((int(parts[1]), int(parts[2])))
    elif parts[0] == "drop":
        rented.discard((int(parts[1]), int(parts[2])))
    else:
        rows = sorted(
            (price[(shop, movie)], shop, movie) for shop, movie in rented
        )
        print(*(f"{shop} {movie}" for _, shop, movie in rows[:5]))
