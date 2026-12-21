def largest(vals):
    champ = vals[0]
    pos = 1
    while pos < len(vals):
        if vals[pos] > champ:
            champ = vals[pos]
        pos += 1
    return champ
print(largest([3, 1, 4, 1, 5, 9, 2]))
