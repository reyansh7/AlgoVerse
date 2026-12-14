import sys


class Account:
    def __init__(self, owner, balance=0):
        self.owner = owner
        self.balance = balance
        self.history = []

    def deposit(self, amt):
        self.balance += amt
        self.history.append(("dep", amt))

    def withdraw(self, amt):
        if amt > self.balance:
            return False
        self.balance -= amt
        self.history.append(("wd", amt))
        return True


acc = Account("sam", 100)
acc.deposit(50)
print(acc.withdraw(120), acc.balance)
ok = acc.withdraw(500)
print(ok, acc.balance, acc.history)
if not ok:
    print("insufficient funds")
    sys.exit(3)
