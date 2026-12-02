#include <stdio.h>

/* C has no language exceptions. This fixture still runs so the adapter can
   emit a documented gap instead of inventing throws. */
int boom(void) {
  return 1;
}

int main(void) {
  printf("%d\n", boom());
  return 0;
}
