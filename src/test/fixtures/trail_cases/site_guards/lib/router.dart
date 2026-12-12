import 'package:go_router/go_router.dart';
import 'pages.dart';
final router = GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  GoRoute(path: '/other', builder: (c, s) => const OtherPage()),
  GoRoute(path: '/a', builder: (c, s) => const APage()),
  GoRoute(path: '/b', builder: (c, s) => const BPage()),
  GoRoute(path: '/c', builder: (c, s) => const CPage()),
  GoRoute(path: '/help', builder: (c, s) => const HelpPage()),
]);
