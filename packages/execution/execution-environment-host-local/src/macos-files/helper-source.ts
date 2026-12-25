/** The calls Node has no way to, one at a time and with nothing decided here. A request is fields ended by NUL and
 *  one NUL more; the answer is a line: an errno, and a word when there is one. */
export const filesHelperSource = String.raw`
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/attr.h>
#include <sys/mount.h>
#include <sys/acl.h>
#include <sys/time.h>
#include <copyfile.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/resource.h>

#define TURNS "/private/var/tmp/omne-file-turns"
/* None is held from one call to the next, so whatever is changed takes no more than this. */
#define FILES_MOST 32
#define KEPT_FLAGS (UF_HIDDEN | UF_NODUMP)
#define FIXED_FLAGS (UF_IMMUTABLE | UF_APPEND | SF_IMMUTABLE | SF_APPEND)

static char *request;
static size_t request_room;
static char **fields;
static size_t field_count, field_room;
static size_t next_field;

static int fail(int code) { errno = code; return -1; }
static void *resized(void *old, size_t size) {
  void *grown = realloc(old, size);
  if (!grown) exit(2);
  return grown;
}

static int read_request(void) {
  size_t size = 0;
  field_count = next_field = 0;
  for (size_t start = 0;;) {
    int c = getchar();
    if (c == EOF) return 0;
    if (size == request_room) request = resized(request, request_room = request_room * 2 + 256);
    request[size++] = (char)c;
    if (c) continue;
    if (size - 1 == start) break;
    if (field_count == field_room) fields = resized(fields, (field_room = field_room * 2 + 16) * sizeof *fields);
    fields[field_count++] = (char *)(uintptr_t)start;
    start = size;
  }
  for (size_t i = 0; i < field_count; i++) fields[i] = request + (uintptr_t)fields[i];
  return 1;
}
static const char *field(void) { return next_field < field_count ? fields[next_field++] : ""; }

/* The directories of the call under way. */
static int directories[2];
static size_t directory_count;

static int directory_field(void) {
  const char *id = field(), *path = field();
  int fd = open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC | (strncmp(path, "/.vol/", 6) ? O_NOFOLLOW_ANY : O_NOFOLLOW));
  if (fd < 0) return -1;
  struct stat s;
  char own[64];
  if (fstat(fd, &s) != 0) { close(fd); return -1; }
  snprintf(own, sizeof own, "%lld:%llu", (long long)s.st_dev, (unsigned long long)s.st_ino);
  if (strcmp(own, id) != 0) { close(fd); return fail(ESTALE); }
  return directories[directory_count++] = fd;
}
static void leave_directories(void) { while (directory_count) close(directories[--directory_count]); }

static int turns = -1;
static size_t turns_held;

static int open_turns(void) {
  turns = open(TURNS, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0666);
  if (turns < 0) return -1;
  struct stat s;
  if (fstat(turns, &s) != 0) return -1;
  if (!S_ISREG(s.st_mode)) return fail(EFTYPE);
  if (s.st_uid == geteuid() && (s.st_mode & 0777) != 0666) fchmod(turns, 0666);
  return 0;
}
static int is_current(void) {
  struct stat held, named;
  return fstat(turns, &held) == 0 && lstat(TURNS, &named) == 0 && held.st_dev == named.st_dev && held.st_ino == named.st_ino;
}
static int set_turn(const char *at, short type, uint64_t until) {
  struct flocktimeout wait = {0};
  wait.fl.l_start = strtoll(at, NULL, 10); wait.fl.l_len = 1; wait.fl.l_type = type; wait.fl.l_whence = SEEK_SET;
  if (type == F_UNLCK) return fcntl(turns, F_SETLK, &wait.fl);
  for (;;) {
    uint64_t now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW), left = until > now ? until - now : 1;
    wait.timeout.tv_sec = (time_t)(left / 1000000000); wait.timeout.tv_nsec = (long)(left % 1000000000);
    if (fcntl(turns, F_SETLKWTIMEOUT, &wait) == 0) return 0;
    if (errno != EINTR) return -1;
  }
}
static int take_turns(void) {
  uint64_t until = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) + strtoull(field(), NULL, 10) * 1000000;
  for (;;) {
    if (turns < 0 && open_turns() != 0) return -1;
    size_t taken = next_field;
    for (; taken < field_count; taken++) if (set_turn(fields[taken], F_WRLCK, until) != 0) break;
    int code = taken == field_count ? is_current() ? 0 : EAGAIN : errno;
    if (code == 0) { turns_held += field_count - next_field; return 0; }
    while (taken > next_field) set_turn(fields[--taken], F_UNLCK, 0);
    if (code != EAGAIN || turns_held) return fail(code);
    close(turns); turns = -1;
  }
}
static int leave_turns(void) {
  for (; next_field < field_count; turns_held--) if (set_turn(field(), F_UNLCK, 0) != 0) return -1;
  return 0;
}

static int may_take(int parent, const char *name) {
  struct stat s;
  if (fstatat(parent, name, &s, AT_SYMLINK_NOFOLLOW) != 0) return -1;
  if (s.st_flags & SF_DATALESS) return fail(EDEADLK);
  if (s.st_flags & FIXED_FLAGS) return fail(EPERM);
  if (fchdir(parent) != 0) return -1;
  struct { struct accessx_descriptor asked[1]; char name[1024]; } ask = {0};
  int refused = 0;
  ask.asked[0].ad_name_offset = sizeof ask.asked; ask.asked[0].ad_flags = _DELETE_OK;
  if (strlcpy(ask.name, name, sizeof ask.name) >= sizeof ask.name) return fail(ENAMETOOLONG);
  if (accessx_np(ask.asked, sizeof ask, &refused, KAUTH_UID_NONE) != 0) return -1;
  return refused ? fail(refused) : 0;
}
static int without_controls(int fd) {
  acl_t none = acl_init(0);
  int done = none ? acl_set_fd_np(fd, none, ACL_TYPE_EXTENDED) : -1;
  int code = errno;
  acl_free(none); errno = code;
  return done;
}
static int loosen(int parent, const char *name) {
  int fd = openat(parent, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  if (fd < 0) return -1;
  int done = without_controls(fd), code = errno;
  close(fd); errno = code;
  return done;
}
static int copy_traits(int parent, const char *name, const char *to) {
  int from = openat(parent, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  int into = openat(parent, to, O_RDWR | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  struct stat was, now;
  if (from >= 0 && into >= 0 && fstat(from, &was) == 0 && fstat(into, &now) == 0) {
    without_controls(into);
    fcopyfile(from, into, NULL, COPYFILE_XATTR | COPYFILE_ACL);
    if (was.st_flags & KEPT_FLAGS) fchflags(into, now.st_flags | (was.st_flags & KEPT_FLAGS));
    struct attrlist birth = {.bitmapcount = ATTR_BIT_MAP_COUNT, .commonattr = ATTR_CMN_CRTIME};
    fsetattrlist(into, &birth, &was.st_birthtimespec, sizeof was.st_birthtimespec, 0);
  }
  if (from >= 0) close(from);
  if (into >= 0) close(into);
  return 0;
}

static const char *swap_way(int fd) {
  struct statfs volume;
  struct { uint32_t size; vol_capabilities_attr_t can; } __attribute__((aligned(4), packed)) found;
  struct attrlist ask = {.bitmapcount = ATTR_BIT_MAP_COUNT, .volattr = ATTR_VOL_INFO | ATTR_VOL_CAPABILITIES};
  if (fstatfs(fd, &volume) != 0 || !(volume.f_flags & MNT_LOCAL)) return "none";
  if (getattrlist(volume.f_mntonname, &ask, &found, sizeof found, 0) != 0) return "none";
  uint32_t can = found.can.capabilities[VOL_CAPABILITIES_INTERFACES] & found.can.valid[VOL_CAPABILITIES_INTERFACES];
  if (!(can & VOL_CAP_INT_RENAME_EXCL)) return "none";
  if (strcmp(volume.f_fstypename, "apfs") == 0 && (can & VOL_CAP_INT_RENAME_SWAP)) return "exchange";
  return strcmp(volume.f_fstypename, "hfs") == 0 ? "link" : "none";
}

static int perform(const char *call, const char **word) {
  if (strcmp(call, "turns") == 0) return take_turns();
  if (strcmp(call, "leave") == 0) return leave_turns();
  if (strcmp(call, "way-of-3") == 0) { *word = swap_way(3); return 0; }
  int parent = directory_field();
  if (parent < 0) return -1;
  if (strcmp(call, "path") == 0) {
    static char path[PATH_MAX];
    if (fcntl(parent, F_GETPATH, path) != 0) return -1;
    if (strchr(path, '\n')) return fail(EILSEQ);
    *word = path;
    return 0;
  }
  if (strcmp(call, "way") == 0) { *word = swap_way(parent); return 0; }
  const char *name = field();
  if (strcmp(call, "remove") == 0) return unlinkat(parent, name, 0);
  if (strcmp(call, "remove-directory") == 0) return unlinkat(parent, name, AT_REMOVEDIR);
  if (strcmp(call, "may-take") == 0) return may_take(parent, name);
  if (strcmp(call, "loosen") == 0) return loosen(parent, name);
  if (strcmp(call, "copy-traits") == 0) return copy_traits(parent, name, field());
  if (strcmp(call, "exchange") == 0) return renameatx_np(parent, name, parent, field(), RENAME_SWAP);
  if (strcmp(call, "add-name") == 0) return linkat(parent, name, parent, field(), 0);
  int over = strcmp(call, "move-over") == 0;
  if (!over && strcmp(call, "move-to-free") != 0) return fail(ENOSYS);
  int to = directory_field();
  if (to < 0) return -1;
  return over ? renameat(parent, name, to, field()) : renameatx_np(parent, name, to, field(), RENAME_EXCL);
}

int main(void) {
  struct rlimit files;
  if (getrlimit(RLIMIT_NOFILE, &files) == 0) {
    files.rlim_cur = files.rlim_max < FILES_MOST ? files.rlim_max : FILES_MOST;
    setrlimit(RLIMIT_NOFILE, &files);
  }
  while (read_request()) {
    const char *word = "";
    int code = perform(field(), &word) == 0 ? 0 : errno;
    leave_directories();
    if (printf("%d %s\n", code, word) < 0 || fflush(stdout) != 0) return 1;
  }
  return 0;
}
`
