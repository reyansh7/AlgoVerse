def go():
    xs = [1, 2]
    xs.append(3)
    xs[0] = 9
    return xs


if __name__ == '__main__':
    print(go())
