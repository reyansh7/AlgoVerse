def boom():
    try:
        raise ValueError('nope')
    except ValueError:
        return 1


if __name__ == '__main__':
    print(boom())
