import 'main.dart';

class PushService {
  String pending = '';

  void onMessage(Map<String, dynamic> data) {
    final String target = data['route'];
    navKey.currentState?.pushNamed(target);
    navKey.currentState!.pushNamed(data['route'] as String);
  }

  void openInbox() {
    navKey.currentState?.pushNamed('/inbox');
  }

  void flush() {
    // `pushNamed` is navigation whatever the receiver is called; `push` through the key's `currentState` is too.
    final NavigatorState state = navKey.currentState!;
    state.pushNamed(pending);
    navKey.currentState?.push(MaterialPageRoute(builder: (_) => buildPage(pending)));
  }
}
