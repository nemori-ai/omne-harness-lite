import Foundation

@main struct Asked {
  static func main() {
    print("begins")
    fflush(stdout)
    goes(within: 0.5) { while true { sleep(1) } }
  }
}
