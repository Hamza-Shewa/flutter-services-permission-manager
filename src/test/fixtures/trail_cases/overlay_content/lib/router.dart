import 'package:go_router/go_router.dart';
import 'pages.dart';
final router = GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
]);
