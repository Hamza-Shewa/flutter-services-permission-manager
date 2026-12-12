import 'package:go_router/go_router.dart';
import 'package:same_name_classes/pages/zeta/purchase_page.dart';
import '../pages/barrel.dart';
import '../home/home_page.dart';

part 'routes.dart';

class App extends StatelessWidget {
  const App({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp.router(routerConfig: buildRouter());
}
