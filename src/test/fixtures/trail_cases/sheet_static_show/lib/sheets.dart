import 'package:another_flushbar/flushbar.dart';

extension Sheets on BuildContext {
  Future<T?> showSheet<T>(Widget child) => showModalBottomSheet<T>(context: this, builder: (_) => child);

  // `show` of a package object: not `ReasonSheet.show`, which only a call on ReasonSheet reaches.
  void flash(String message) {
    Flushbar(message: message).show(this);
  }
}

class Toast {
  static void show(String message) {}
}
