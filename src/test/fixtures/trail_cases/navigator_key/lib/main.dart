import 'pages.dart';
final navKey = GlobalKey<NavigatorState>();
class App extends StatelessWidget {
  Widget build(BuildContext context) => MaterialApp(navigatorKey: navKey, routes: {
    '/': (c) => const HomePage(),
    '/inbox': (c) => const InboxPage(),
  });
}
