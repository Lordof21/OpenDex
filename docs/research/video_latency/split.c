/* scrcpy writes a frame as write(header 12 B) then write(payload); adbd drains a local socket with read() until EAGAIN and
 * sends what it got as ONE adb packet (system/core adb/sockets.cpp, local_socket_flush_outgoing).
 * How often does a sleeping reader wake up and drain the header ALONE?  usage: ./split [gap_us] [writev=0|1] */
#define _GNU_SOURCE
#include <fcntl.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
static void spin(long us) { struct timespec a, b; clock_gettime(CLOCK_MONOTONIC, &a);
  do clock_gettime(CLOCK_MONOTONIC, &b); while ((b.tv_sec - a.tv_sec) * 1000000 + (b.tv_nsec - a.tv_nsec) / 1000 < us); }
int main(int argc, char **argv) {
  long gap = argc > 1 ? atol(argv[1]) : 0; int vec = argc > 2 ? atoi(argv[2]) : 0, frames = 3000, sv[2];
  static char buf[1 << 20]; int size = 16000;
  socketpair(AF_UNIX, SOCK_STREAM, 0, sv);
  if (fork() == 0) {
    close(sv[0]);
    for (int i = 0; i < frames; i++) {
      usleep(2000);                                   /* the reader is asleep again when the next frame comes */
      if (vec) { struct iovec v[2] = {{buf, 12}, {buf, size}}; if (writev(sv[1], v, 2) < 0) exit(1); }
      else { if (write(sv[1], buf, 12) < 0) exit(1); if (gap) spin(gap); if (write(sv[1], buf, size) < 0) exit(1); }
    }
    exit(0);
  }
  close(sv[1]); fcntl(sv[0], F_SETFL, O_NONBLOCK);
  long total = 0, wakeups = 0, alone = 0; struct pollfd p = {sv[0], POLLIN, 0};
  for (;;) {
    poll(&p, 1, -1); long got = 0; ssize_t r;
    while ((r = read(sv[0], buf, sizeof buf - got)) > 0) got += r;
    if (got) { wakeups++; total += got; if (got == 12) alone++; }
    if (r == 0) break;
  }
  printf("gap=%ldus writev=%d  frames=%d  header-only packets=%ld (%.1f%%)  packets/frame=%.2f\n",
         gap, vec, frames, alone, 100.0 * alone / frames, (double)wakeups / frames);
  return 0;
}
