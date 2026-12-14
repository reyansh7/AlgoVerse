def shift(text, k):
    out = []
    for ch in text:
        if ch.isupper():
            out.append(chr((ord(ch) - 65 + k) % 26 + 65))
        elif ch.islower():
            out.append(chr((ord(ch) - 97 + k) % 26 + 97))
        else:
            out.append(ch)
    return "".join(out)


def vowel_count(s):
    return sum(1 for c in s.lower() if c in "aeiou")


msg = "Hello, World"
enc = shift(msg, 5)
print(enc)
print(shift(enc, -5))
print(vowel_count(msg), msg.upper(), msg[::-1])
