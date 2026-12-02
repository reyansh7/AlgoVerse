#include <stdio.h>

void go(void) {
  int xs[4] = {1, 2, 0, 0};
  xs[2] = 3;
  xs[0] = 9;
  printf("[%d, %d, %d]\n", xs[0], xs[1], xs[2]);
}

int main(void) {
  go();
  return 0;
}
