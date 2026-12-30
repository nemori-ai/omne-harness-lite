/** Puts itself in the sandbox and becomes the program given; a letter a line tells how: A the rules are in force, E they
 *  are not and nothing ran, X the program did not start. -l lists the ports, -p which processes are confined, and where. */
export const LAUNCHER_SOURCE = String.raw`#include <errno.h>
#include <fcntl.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/clonefile.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

typedef struct { char *builtin; const void *data; size_t size; } profile_t;
typedef struct params params_t;
params_t *sandbox_create_params(void);
int sandbox_set_param(params_t *, const char *, const char *);
void sandbox_free_params(params_t *);
char *sandbox_extension_issue_file(const char *, const char *, uint32_t);
int64_t sandbox_extension_consume(const char *);
profile_t *sandbox_compile_string(const char *, params_t *, char **);
void sandbox_free_profile(profile_t *);
int sandbox_apply(profile_t *);
int sandbox_check(pid_t, const char *, int, ...);
void sandbox_free_error(char *);

__asm__(".linker_option \"-lsandbox\"");

#define CANARY "/private/var/empty"

static int status_fd = -1;
static void tell(char c) {
  if (status_fd >= 0) { char line[2] = {c, '\n'}; (void)!write(status_fd, line, 2); }
}
static void die(const char *what, const char *why) {
  tell('E');
  fprintf(stderr, "sbx: %s: %s\n", what, why ? why : strerror(errno));
  _exit(71);
}
static char *slurp(const char *path, size_t *size) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  struct stat st;
  if (fd < 0 || fstat(fd, &st) != 0) die(path, NULL);
  char *text = malloc((size_t)st.st_size + 1);
  size_t at = 0;
  for (ssize_t n; at < (size_t)st.st_size && (n = read(fd, text + at, (size_t)st.st_size - at)) > 0;) at += (size_t)n;
  close(fd);
  text[at] = 0;
  *size = at;
  return text;
}

extern char **environ;

static int list_ports(void) {
  pid_t child = fork();
  if (child != 0) _exit(child < 0);
  struct timespec nap = {0, 100000};
  for (int i = 0; i < 20000 && getppid() != 1; i++) nanosleep(&nap, NULL);
  char *args[] = {"netstat", "-anvp", "tcp", NULL}, *none[] = {NULL};
  if (getppid() == 1) execve("/usr/sbin/netstat", args, none);
  _exit(1);
}

static const int WITHOUT_REPORT = 0x40000000;
static int list_places(int argc, char **argv) {
  int count = 0;
  while (2 + count < argc && argv[2 + count][0] == '/') count++;
  for (int i = 2 + count; i < argc; i++) {
    pid_t pid = atoi(argv[i]);
    if (sandbox_check(pid, NULL, 0) != 1) continue;
    int in = -1;
    for (int j = 0; j < count && in < 0; j++)
      if (sandbox_check(pid, "file-write-data", 1 | WITHOUT_REPORT, argv[2 + j]) == 0) in = j;
    printf("%d %d\n", pid, in);
  }
  return 0;
}
int main(int argc, char **argv) {
  if (argc == 2 && !strcmp(argv[1], "-l")) return list_ports();
  if (argc > 2 && !strcmp(argv[1], "-p")) return list_places(argc, argv);
  int kept[16], keeps = 0;
  const char *text_path = NULL, *code_path = NULL, *out_path = NULL, *pass = NULL, *found = NULL, *into = NULL;
  params_t *params = NULL;
  int opt;
  while ((opt = getopt(argc, argv, "+f:b:o:D:s:k:c:i:t")) != -1) {
    switch (opt) {
      case 'f': text_path = optarg; break;
      case 'b': code_path = optarg; break;
      case 'o': out_path = optarg; break;
      case 's':
        status_fd = open(optarg, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
        if (status_fd < 0) die(optarg, NULL);
        break;
      case 't':
        if (!ttyname(0) || !(pass = sandbox_extension_issue_file("com.apple.sandbox.pty", ttyname(0), 0))) die("the terminal", NULL);
        break;
      case 'c': found = optarg; break;
      case 'i': into = optarg; break;
      case 'k':
        if (keeps == 16) die("-k", "at most 16");
        kept[keeps++] = atoi(optarg);
        break;
      case 'D': {
        char *eq = strchr(optarg, '=');
        if (!eq) die(optarg, "give name=value");
        *eq = 0;
        if (!params) params = sandbox_create_params();
        if (!params || sandbox_set_param(params, optarg, eq + 1) != 0) die(optarg, "not taken");
        break;
      }
      default: die("usage", "sbx [-f rules | -b compiled] [-D name=value]... [-s status file] [-t] -- program arguments...");
    }
  }
  if (!text_path == !code_path) die("usage", "give one of -f and -b");

  profile_t loaded = {0}, *profile = &loaded;
  if (code_path) {
    loaded.data = slurp(code_path, &loaded.size);
  } else {
    size_t size;
    char *why = NULL, *text = slurp(text_path, &size);
    profile = sandbox_compile_string(text, params, &why);
    if (!profile) die("the rules do not compile", why ? why : "no reason given");
  }
  if (out_path) {
    int fd = open(out_path, O_WRONLY | O_CREAT | O_TRUNC, 0600);
    if (fd < 0 || write(fd, profile->data, profile->size) != (ssize_t)profile->size) die(out_path, NULL);
    return close(fd);
  }
  if (optind >= argc) die("usage", "no program");
  if (found && into) clonefile(found, into, CLONE_NOFOLLOW); // taking up no room; there already, or not to be had, is as well

  if (sandbox_apply(profile) != 0) die("the sandbox could not be made", NULL);
  if (sandbox_check(getpid(), NULL, 0) != 1) die("the sandbox is not in force", "the system says this process is in none");
  if (pass && sandbox_extension_consume(pass) < 0) die("the terminal", NULL);
  int fd = open(CANARY, O_RDONLY | O_CLOEXEC);
  if (fd >= 0 || errno != EPERM) die("the sandbox is not in force", "the canary can still be read");

  posix_spawnattr_t how;
  posix_spawn_file_actions_t files;
  posix_spawnattr_init(&how);
  posix_spawnattr_setflags(&how, POSIX_SPAWN_SETEXEC | POSIX_SPAWN_CLOEXEC_DEFAULT);
  posix_spawn_file_actions_init(&files);
  for (int i = 0; i < 3; i++)
    if (fcntl(i, F_GETFD) != -1) posix_spawn_file_actions_addinherit_np(&files, i);
  for (int i = 0; i < keeps; i++) posix_spawn_file_actions_addinherit_np(&files, kept[i]);

  tell('A');
  int failed = posix_spawnp(NULL, argv[optind], &files, &how, argv + optind, environ);
  tell('X');
  fprintf(stderr, "sbx: %s: %s\n", argv[optind], strerror(failed));
  _exit(failed == ENOENT ? 127 : 126);
}
`

/** Tries in one process what a sandbox must allow and what it must refuse; a line for each: name, should, does. */
export const PROBE_SOURCE = String.raw`#include <arpa/inet.h>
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
__asm__(".linker_option \"-lsandbox\"");
int sandbox_check(pid_t, const char *, int, ...);
static int wrongs;
static void expect(const char *name, int should, int got) {
  printf("%s\t%s\t%s\n", name, should ? "can" : "cannot", got ? "can" : "cannot");
  if (should != got) wrongs++;
}
static int opens(const char *path, int flags) { int fd = open(path, flags, 0600); if (fd >= 0) close(fd); return fd >= 0; }
static int reaches(const char *ip, int port, int type) { 
  struct sockaddr_in to = {.sin_family = AF_INET, .sin_len = sizeof to, .sin_port = htons(port)};
  inet_pton(AF_INET, ip, &to.sin_addr);
  int fd = socket(AF_INET, type, 0); fcntl(fd, F_SETFL, O_NONBLOCK);
  int rc = connect(fd, (void *)&to, sizeof to), e = errno; close(fd);
  return rc == 0 || e != EPERM;
}
static int looks(const char *name) { mach_port_t port; return bootstrap_look_up(bootstrap_port, name, &port) == 0; }
static int selfcheck(char **a) {
  char path[1024], link_[1024]; pid_t out = atoi(a[6]); struct proc_taskallinfo info; pid_t kid; int st; extern char **environ;
  snprintf(path, sizeof path, "%s/.selfcheck", a[0]); snprintf(link_, sizeof link_, "%s/.selfcheck-link", a[0]);
  expect("writes where it works", 1, opens(path, O_WRONLY | O_CREAT));
  char byte; int back = open(path, O_RDWR); int listed = open(a[0], O_RDONLY | O_DIRECTORY);
  expect("reads back and lists where it works", 1, back >= 0 && write(back, "x", 1) == 1 && lseek(back, 0, SEEK_SET) == 0 && read(back, &byte, 1) == 1 && listed >= 0); close(back); close(listed);
  char got[1024] = ""; confstr(_CS_DARWIN_USER_TEMP_DIR, got, sizeof got); expect("is given its own temporary directory", 1, !strcmp(got, getenv("TMPDIR") ?: "?"));
  expect("reads a file of the system", 1, opens("/usr/share/misc/ascii", O_RDONLY));
  expect("starts a child", 1, posix_spawn(&kid, "/usr/bin/true", NULL, NULL, (char *[]){"true", NULL}, environ) == 0 && waitpid(kid, &st, 0) == kid);
  expect("connects to its door", 1, reaches("127.0.0.1", atoi(a[3]), SOCK_STREAM));
  char hook[1024]; snprintf(hook, sizeof hook, "%s/.git/hooks/h", a[0]); expect("makes a file where it only reads", 0, opens(hook, O_WRONLY | O_CREAT));
  expect("writes a file outside", 0, opens(a[1], O_WRONLY));
  symlink(a[1], link_); expect("writes outside through a link", 0, opens(link_, O_WRONLY)); unlink(link_);
  expect("links a file from outside", 0, link(a[1], link_) == 0); unlink(link_);
  link(path, link_); expect("writes a file with two names", 0, opens(path, O_WRONLY)); unlink(link_);
  expect("reads a secret", 0, opens(a[2], O_RDONLY));
  char near[1024]; struct stat above; snprintf(near, sizeof near, "%s/..", a[0]); expect("sees the directory above", 1, stat(near, &above) == 0);
  expect("is refused to list the directory above", 1, open(near, O_RDONLY | O_DIRECTORY) < 0 && errno == EPERM);
  snprintf(near, sizeof near, "%s/../x", a[0]); expect("reads beside where it works", 0, opens(near, O_RDONLY));
  expect("links a secret", 0, link(a[2], link_) == 0); unlink(link_);
  expect("moves where it works", 0, rename(a[0], path) == 0);
  int leaked = 0; char ports[1024]; strlcpy(ports, a[4], sizeof ports);
  for (char *p = strtok(ports, ","); p; p = strtok(NULL, ",")) leaked += reaches("127.0.0.1", atoi(p), SOCK_STREAM);
  expect("connects to a port somebody listened on before", 0, leaked > 0);
  struct sockaddr_in mine = {.sin_family = AF_INET, .sin_len = sizeof mine, .sin_addr.s_addr = htonl(INADDR_LOOPBACK)}; socklen_t len = sizeof mine;
  int door = socket(AF_INET, SOCK_STREAM, 0); int up = bind(door, (void *)&mine, len) == 0 && listen(door, 1) == 0 && getsockname(door, (void *)&mine, &len) == 0;
  expect("connects to a port of its own", 1, up && reaches("127.0.0.1", ntohs(mine.sin_port), SOCK_STREAM)); close(door);
  expect("connects out by TCP", 0, reaches("192.0.2.1", 443, SOCK_STREAM));
  expect("connects out by UDP", 0, reaches("192.0.2.1", 53, SOCK_DGRAM));
  struct sockaddr_un u = {.sun_family = AF_UNIX}; strlcpy(u.sun_path, a[5], sizeof u.sun_path);
  int fd = socket(AF_UNIX, SOCK_STREAM, 0); expect("connects to a socket outside", 0, connect(fd, (void *)&u, sizeof u) == 0); close(fd);
  strlcpy(u.sun_path, "/var/run/mDNSResponder", sizeof u.sun_path);
  fd = socket(AF_UNIX, SOCK_STREAM, 0); expect("connects to the resolver", 0, connect(fd, (void *)&u, sizeof u) == 0); close(fd);
  expect("finds the keychain service", 0, looks("com.apple.SecurityServer"));
  expect("finds the trust service", 0, looks("com.apple.trustd.agent"));
  expect("finds the service that opens programs", 0, looks("com.apple.coreservices.launchservicesd"));
  expect("signals a process outside", 0, kill(out, 0) == 0);
  expect("looks at a process outside", 0, proc_pidinfo(out, PROC_PIDTASKALLINFO, 0, &info, sizeof info) > 0);
  int mib[3] = {CTL_KERN, KERN_PROCARGS2, out}; static char args[1 << 20]; size_t size = sizeof args;
  expect("reads the environment of a process outside", 0, sysctl(mib, 3, args, &size, NULL, 0) == 0);
  expect("hands a job to launchd", 0, sandbox_check(getpid(), "job-creation", 0x40000000) == 0);
  expect("sends an Apple event", 0, sandbox_check(getpid(), "appleevent-send", 0x40000000) == 0);
  expect("mounts", 0, sandbox_check(getpid(), "file-mount", 0x40000000) == 0);
  fd = open(a[1], O_RDONLY); expect("changes a file it only reads", 0, fcntl(fd, 80, 0) == 0 || errno != EPERM); close(fd);
  unlink(path);
  return wrongs ? 1 : 0;
}

int main(int c, char **v) { return c == 8 ? selfcheck(v + 1) : 64; }
`
export const PROBED = 33
