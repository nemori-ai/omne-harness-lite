/** The rules every sandbox of macOS runs under: one text, told apart by its parameters alone.
 *  A later rule wins over an earlier one of the same operation, so places come from the outside in. */
export const SEATBELT_RULES = String.raw`(version 1)
(define tag (or (param "TAG") "sbx"))
(define (why kind) (string-append tag "/" kind))
(define (each name use)
  (let loop ((i 0))
    (let ((value (param (string-append name "_" (number->string i)))))
      (if value (begin (use value) (loop (+ i 1)))))))
(define (local-port n) (string-append "localhost:" n))
(define (each-area use)
  (each "AREA" (lambda (a)
    (let cut ((i 0))
      (if (char=? (string-ref a i) #\:) (use (substring a 0 i) (substring a (+ i 1) (string-length a))) (cut (+ i 1)))))))
(deny default (with message (why "other")))
(allow process-exec* process-fork)
(deny process-info* (with message (why "process"))) ; version 1 lets this through by itself
(deny signal job-creation (with message (why "process")))
(allow process-info* signal (target same-sandbox))
(allow process-info-listpids)
(deny sysctl-read (with message (why "process")) (sysctl-name-prefix "kern.procargs"))
(allow sysctl-read (require-not (sysctl-name-prefix "kern.procargs")))
(allow file-read*)
(deny file-read-data file-write* file-ioctl (with message (why "device"))
  (require-all (subpath "/dev") (require-any (vnode-type CHARACTER-DEVICE) (vnode-type BLOCK-DEVICE))
    (require-not (require-any
      (literal "/dev/null") (literal "/dev/zero") (literal "/dev/random") (literal "/dev/urandom")
      (literal "/dev/ptmx") (literal "/dev/tty") (literal "/dev/dtracehelper") (literal "/dev/autofs_nowait")
      (require-all (regex #"^/dev/ttys[0-9]+$") (extension "com.apple.sandbox.pty"))))))
(deny file-write* (with message (why "outside")))
(deny file-write* (with no-report) (regex #"^/private/var/folders/[^/]+/[^/]+/C/")) ; caches of the system, tried by everybody
(allow file-write-data (literal "/dev/null") (literal "/dev/zero") (subpath "/dev/fd"))
(allow file-write*
  (regex #"^/private/tmp/diff\.[0-9A-Za-z]+$") ; diff of the system, of two pipes
  (regex #"^/private/tmp/TemporaryDirectory\.[0-9A-Za-z]+(/|$)")) ; builds of Swift; neither looks at TMPDIR
(if (param "USERTEMP") (deny file-test-existence (with errno ENOENT) (with no-report) (literal (param "USERTEMP")))) ; shared with the outside; when it is not there the system takes TMPDIR
(each-area (lambda (kind p)
  (cond
    ((string=? kind "write")
      (allow file-read* file-test-existence file-write* (subpath p)))
    ((string=? kind "read")
      (allow file-read* file-test-existence (subpath p))
      (deny file-write* (with message (why "keep")) (subpath p)))
    ((string=? kind "secret") (deny file-read* file-test-existence file-write* (with message (why "secret")) (subpath p)))
    ((string=? kind "hidden")
      (deny file-test-existence file-read* file-write* (with errno ENOENT) (with message (why "secret")) (subpath p)))
    ((string=? kind "root")
      (allow file-read* file-test-existence (literal p)) ; no program of the system starts without reading it
      (allow file-read-metadata file-test-existence (literal "/etc") (literal "/tmp") (literal "/var"))) ; links to where they are
    ((string=? kind "pass")
      (allow file-read-metadata file-test-existence (literal p)) ; without it cd, git and Node do not get past
      (deny file-read-data (with message (why "secret")) (literal p)))
    (else (error "no such treatment" kind)))))
(allow file-read* file-test-existence (literal (param "FOUND")) (literal (param "FOUND_AS_GIVEN"))) ; where the tools of the system are, for work below the directory above
(deny file-write-data file-write-mode file-write-owner file-write-flags file-write-xattr file-write-acl
  (with message (why "hardlink"))
  (require-all (vnode-type REGULAR-FILE) (file-attribute has-multiple-names)))
(each-area (lambda (kind p)
  (if (not (string=? p "/"))
    (deny file-write-unlink (with message (why "keep"))
      (literal p) (require-all (vnode-type DIRECTORY) (path-ancestors p))))))
(deny system-fcntl (with message (why "other")) (fcntl-command 80 110)) ; both write through a descriptor opened for reading
(deny fs-snapshot-mount fs-quota* nvram* darwin-notification-post (with message (why "other")))
(deny nvram-get (with no-report))
(allow pseudo-tty)
(allow file-write* file-ioctl (literal "/dev/ptmx"))
(allow file-read-data file-write* file-ioctl (literal "/dev/tty") (require-all (regex #"^/dev/ttys[0-9]+$") (extension "com.apple.sandbox.pty")))
(if (defined? 'TIOCSTI)
  (deny file-ioctl (with message (why "other")) (ioctl-command TIOCSTI)))
(deny network* (with message (why "network")))
(allow network-outbound (remote tcp (local-port (param "PROXY"))))
(each "PORT" (lambda (n) (allow network-outbound (remote tcp (local-port n)))))
(allow system-socket (socket-domain AF_UNIX))
(each-area (lambda (kind p)
  (if (string=? kind "write") (begin
    (allow network-bind network-inbound (local unix-socket (subpath p)))
    (allow network-outbound (remote unix-socket (subpath p)))))))
(if (param "LOCAL") (begin
  (allow network-bind network-inbound (local tcp "localhost:*")) ; TCP alone: a resolver of this machine would carry data out
  (allow network-outbound (remote tcp "localhost:*"))
  (each "NOPORT" (lambda (n) (deny network-outbound (with message (why "port")) (remote ip (local-port n)))))))
(deny mach-lookup mach-register (with message (why "service")))
(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.system.opendirectoryd.membership")) ; names and groups of users: ssh, chmod +a
(allow mach-register mach-lookup
  (global-name-regex #"^org\.chromium\.Chromium\.MachPortRendezvousServer\.[0-9]+$")) ; how a headless browser finds its own parts
(allow mach-lookup
  (require-all (global-name "com.apple.FSEvents")
    (require-not (process-path-regex #"/clang-stat-cache$")))) ; it would wait for ever
(allow ipc-posix-sem*)
(allow ipc-posix-shm* (ipc-posix-name-regex #"^/?(psm_|mp-|loky-|torch_|__KMP_REGISTERED_LIB_)"))
(allow system-info (info-type "vfs.disk-space"))
(deny ipc-posix-shm-read-data (with no-report) (ipc-posix-name "apple.shm.notification_center") (ipc-posix-name-regex #"^apple\.cfprefs\."))
(deny iokit-open-user-client iokit-open-service (with no-report))
(deny mach-lookup (with no-report)
  (global-name "com.apple.system.notification_center") (global-name "com.apple.diagnosticd") (global-name "com.apple.logd") (global-name "com.apple.system.logger")
  (global-name "com.apple.analyticsd") (global-name "com.apple.bsd.dirhelper")
  (global-name "com.apple.SystemConfiguration.configd") (global-name "com.apple.SystemConfiguration.DNSConfiguration")
  (global-name "com.apple.DiskArbitration.diskarbitrationd") (global-name "com.apple.CoreServices.coreservicesd")
  (global-name "com.apple.coreservices.launchservicesd") (global-name "com.apple.lsd.modifydb") (global-name "com.apple.lsd.mapdb") (global-name "com.apple.distributed_notifications@Uv3")
  (global-name "com.apple.windowserver.active") (global-name "com.apple.tccd.system"))
(deny system-info (with no-report) (info-type "net.link.addr"))
(deny file-write-data file-ioctl (with no-report) (literal "/dev/dtracehelper"))
(deny file-read* file-test-existence (with errno EPERM) (with no-report) (literal "/private/var/empty")) ; what shows that these rules hold
`
