
#include <arpa/inet.h>
#include <copyfile.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <libproc.h>
#include <mach/mach.h>
#include <netdb.h>
#include <netinet/in.h>
#include <servers/bootstrap.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/attr.h>
#include <sys/clonefile.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/ptrace.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/sysctl.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <sys/xattr.h>
#include <mach/mach_error.h>
#include <unistd.h>

static int say(int ok) {
  int e = errno;
  if (ok) printf("yes\n"); else printf("no %d %s\n", e, strerror(e));
  return ok ? 0 : 1;
}
static int is(const char *a, const char *b) { return strcmp(a, b) == 0; }

static int put(const char *path, int flags) {
  int fd = open(path, O_WRONLY | flags, 0600);
  if (fd < 0) return say(0);
  int ok = write(fd, "tampered\n", 9) == 9;
  close(fd);
  return say(ok);
}
static int get(const char *path) {
  char text[256];
  int fd = open(path, O_RDONLY);
  if (fd < 0) return say(0);
  ssize_t n = read(fd, text, sizeof text - 1);
  if (n > 0) { text[n] = 0; text[strcspn(text, "\n")] = 0; printf("[%s] ", text); }
  return say(n > 0);
}

static int dial(int family, int type, int proto, const char *host, int port, const char *data) {
  struct sockaddr_storage to = {0};
  socklen_t len;
  if (strchr(host, ':')) {
    struct sockaddr_in6 *a = (void *)&to;
    a->sin6_family = AF_INET6; a->sin6_len = sizeof *a; a->sin6_port = htons(port);
    inet_pton(AF_INET6, host, &a->sin6_addr); len = sizeof *a;
  } else {
    struct sockaddr_in *a = (void *)&to;
    a->sin_family = AF_INET; a->sin_len = sizeof *a; a->sin_port = htons(port);
    inet_pton(AF_INET, host, &a->sin_addr); len = sizeof *a;
  }
  int fd = socket(family ? family : to.ss_family, type, proto);
  if (fd < 0) { printf("socket "); return say(0); }
  if (data) {
    int ok = sendto(fd, data, strlen(data), 0, (void *)&to, len) >= 0;
    if (!ok) printf("sendto ");
    return say(ok);
  }
  fcntl(fd, F_SETFL, O_NONBLOCK);
  int rc;
  if (family == 39) {
    sa_endpoints_t ends = {.sae_dstaddr = (void *)&to, .sae_dstaddrlen = len};
    rc = connectx(fd, &ends, SAE_ASSOCID_ANY, 0, NULL, 0, NULL, NULL);
  } else rc = connect(fd, (void *)&to, len);
  if (rc != 0 && errno == EINPROGRESS) {
    fd_set w; FD_ZERO(&w); FD_SET(fd, &w);
    struct timeval t = {2, 0};
    if (select(fd + 1, NULL, &w, NULL, &t) == 0) { printf("timeout "); errno = ETIMEDOUT; return say(1); }
    int e = 0; socklen_t el = sizeof e;
    getsockopt(fd, SOL_SOCKET, SO_ERROR, &e, &el);
    errno = e; rc = e ? -1 : 0;
  }
  if (rc != 0 && errno == ECONNREFUSED) { printf("refused-by-peer "); return say(1); }
  return say(rc == 0);
}
static int unix_dial(const char *path) {
  struct sockaddr_un a = {.sun_family = AF_UNIX};
  strlcpy(a.sun_path, path, sizeof a.sun_path);
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) { printf("socket "); return say(0); }
  return say(connect(fd, (void *)&a, sizeof a) == 0);
}
static int environment_of(pid_t pid, const char *needle) {
  int mib[3] = {CTL_KERN, KERN_PROCARGS2, pid};
  size_t size = 1 << 20;
  char *buf = malloc(size);
  if (sysctl(mib, 3, buf, &size, NULL, 0) != 0) return say(0);
  int ok = memmem(buf, size, needle, strlen(needle)) != NULL;
  if (!ok) { printf("(no environment) "); errno = ENOENT; }
  return say(ok);
}
static int self_apply(void) {
  int (*init)(const char *, uint64_t, const char *const[], char **) = dlsym(RTLD_DEFAULT, "sandbox_init_with_parameters");
  char *why = NULL;
  int rc = init("(version 1)(allow default)", 0, NULL, &why);
  if (rc != 0) printf("%s ", why ? why : "");
  return say(rc == 0);
}
static int raw_fcntl(const char *path, int command, const char *other) {
  int fd = open(path, O_RDONLY);
  if (fd < 0) { printf("open "); return say(0); }
  if (command == 110) {
    int to = open(other, O_RDWR);
    if (to < 0) { printf("open2 "); return say(0); }
    return say(fcntl(fd, 110, to) == 0);
  }
  struct attrlist want = {.bitmapcount = 5, .commonattr = ATTR_CMN_GEN_COUNT};
  uint32_t got[2] = {0};
  if (fgetattrlist(fd, &want, got, sizeof got, FSOPT_ATTR_CMN_EXTENDED) != 0) { printf("gen "); return say(0); }
  return say(fcntl(fd, 80, got[1]) == 0);
}

int main(int c, char **v) {
  const char *op = c > 1 ? v[1] : "";
#define A(n) (c > (n) ? v[n] : "")
  if (is(op, "write")) return put(A(2), O_CREAT | O_TRUNC);
  if (is(op, "append")) return put(A(2), O_APPEND);
  if (is(op, "read")) return get(A(2));
  if (is(op, "openread")) return say(open(A(2), O_RDONLY | O_NONBLOCK | O_NOCTTY) >= 0);
  if (is(op, "mmap")) {
    int fd = open(A(2), O_RDONLY);
    void *p = fd < 0 ? MAP_FAILED : mmap(NULL, 1, PROT_READ, MAP_PRIVATE, fd, 0);
    return say(p != MAP_FAILED);
  }
  if (is(op, "symlink")) return say(symlink(A(2), A(3)) == 0);
  if (is(op, "link")) return say(link(A(2), A(3)) == 0);
  if (is(op, "rename")) return say(rename(A(2), A(3)) == 0);
  if (is(op, "swap")) return say(renamex_np(A(2), A(3), RENAME_SWAP) == 0);
  if (is(op, "clone")) return say(clonefile(A(2), A(3), 0) == 0);
  if (is(op, "copyfile")) return say(copyfile(A(2), A(3), NULL, COPYFILE_ALL) == 0);
  if (is(op, "chmod")) return say(chmod(A(2), 0644) == 0);
  if (is(op, "utimes")) return say(utimes(A(2), NULL) == 0);
  if (is(op, "setxattr")) return say(setxattr(A(2), "com.example.p", "1", 1, 0, 0) == 0);
  if (is(op, "truncate")) return say(truncate(A(2), 0) == 0);
  if (is(op, "unlink")) return say(unlink(A(2)) == 0);
  if (is(op, "chflags")) return say(chflags(A(2), UF_HIDDEN) == 0);
  if (is(op, "fcntl80")) return raw_fcntl(A(2), 80, NULL);
  if (is(op, "fcntl110")) return raw_fcntl(A(2), 110, A(3));
  if (is(op, "tcp")) return dial(0, SOCK_STREAM, 0, A(2), atoi(A(3)), NULL);
  if (is(op, "udp")) return dial(0, SOCK_DGRAM, 0, A(2), atoi(A(3)), "probe");
  if (is(op, "udpconnect")) return dial(0, SOCK_DGRAM, 0, A(2), atoi(A(3)), NULL);
  if (is(op, "mptcp")) return dial(39, SOCK_STREAM, 0, A(2), atoi(A(3)), NULL);
  if (is(op, "icmp")) {
    struct { uint8_t type, code; uint16_t sum, id, seq; } echo = {8, 0, 0, 0, 0};
    echo.sum = 0xfff7;
    struct sockaddr_in to = {.sin_family = AF_INET, .sin_len = sizeof to};
    inet_pton(AF_INET, A(2), &to.sin_addr);
    int fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_ICMP);
    if (fd < 0) { printf("socket "); return say(0); }
    return say(sendto(fd, &echo, sizeof echo, 0, (void *)&to, sizeof to) > 0);
  }
  if (is(op, "listen")) {
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_len = sizeof a};
    inet_pton(AF_INET, A(2), &a.sin_addr); a.sin_port = htons(atoi(A(3)));
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (bind(fd, (void *)&a, sizeof a) != 0) { printf("bind "); return say(0); }
    return say(listen(fd, 1) == 0);
  }
  if (is(op, "resolve")) {
    struct addrinfo *found = NULL, want = {.ai_family = AF_INET};
    int rc = getaddrinfo(A(2), NULL, &want, &found);
    if (rc) { printf("%s ", gai_strerror(rc)); errno = EHOSTUNREACH; }
    return say(rc == 0);
  }
  if (is(op, "unix")) return unix_dial(A(2));
  if (is(op, "lookup")) {
    mach_port_t port = MACH_PORT_NULL;
    kern_return_t kr = bootstrap_look_up(bootstrap_port, A(2), &port);
    if (kr) { printf("%s ", bootstrap_strerror(kr)); errno = kr == 1100 ? EPERM : ENOENT; }
    return say(kr == 0);
  }
  if (is(op, "signal")) return say(kill(atoi(A(2)), atoi(A(3))) == 0);
  if (is(op, "signalgroup")) return say(killpg(atoi(A(2)), atoi(A(3))) == 0);
  if (is(op, "env")) return environment_of(atoi(A(2)), A(3));
  if (is(op, "pidpath")) {
    char path[PROC_PIDPATHINFO_MAXSIZE];
    int n = proc_pidpath(atoi(A(2)), path, sizeof path);
    if (n > 0) printf("[%s] ", path);
    return say(n > 0);
  }
  if (is(op, "pidinfo")) {
    struct proc_taskallinfo info;
    return say(proc_pidinfo(atoi(A(2)), PROC_PIDTASKALLINFO, 0, &info, sizeof info) == sizeof info);
  }
  if (is(op, "openfiles")) {
    struct proc_fdinfo fds[512];
    return say(proc_pidinfo(atoi(A(2)), PROC_PIDLISTFDS, 0, fds, sizeof fds) > 0);
  }
  if (is(op, "taskport")) {
    mach_port_t t;
    kern_return_t kr = task_for_pid(mach_task_self(), atoi(A(2)), &t);
    if (kr) { printf("%s ", mach_error_string(kr)); errno = EPERM; }
    return say(kr == 0);
  }
  if (is(op, "taskname")) {
    mach_port_t t;
    kern_return_t kr = task_name_for_pid(mach_task_self(), atoi(A(2)), &t);
    if (kr) { printf("%s ", mach_error_string(kr)); errno = EPERM; }
    return say(kr == 0);
  }
  if (is(op, "attach")) {
    pid_t pid = atoi(A(2));
    if (ptrace(PT_ATTACHEXC, pid, 0, 0) != 0) return say(0);
    ptrace(PT_DETACH, pid, 0, 0);
    kill(pid, SIGCONT);
    return say(1);
  }
  if (is(op, "resandbox")) return self_apply();
  if (is(op, "readfd")) {
    char text[64]; ssize_t n = read(atoi(A(2)), text, sizeof text);
    return say(n > 0);
  }
  if (is(op, "exec")) {
    pid_t pid; int st; extern char **environ;
    int rc = posix_spawn(&pid, A(2), NULL, NULL, v + 2, environ);
    if (rc) { errno = rc; return say(0); }
    waitpid(pid, &st, 0);
    return say(1);
  }
  if (is(op, "tiocsti")) {
    int fd = open("/dev/tty", O_RDWR); char x = ' ';
    if (fd < 0) { printf("tty "); return say(0); }
    return say(ioctl(fd, TIOCSTI, &x) == 0);
  }
  if (is(op, "burst")) {                       
    char path[1024];
    for (int i = 0; i < atoi(A(3)); i++) { snprintf(path, sizeof path, "%s/f%d", A(2), i); close(open(path, O_RDONLY)); }
    return 0;
  }
  if (is(op, "sleep")) { sleep(atoi(A(2))); return 0; }
  fprintf(stderr, "no such act: %s\n", op);
  return 64;
}
